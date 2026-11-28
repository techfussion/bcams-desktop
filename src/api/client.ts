/**
 * BCAMS Desktop — Generated OpenAPI API Client
 *
 * Real HTTP client interfacing directly with the backend API.
 * - Bound directly to the OpenAPI v1 contract
 * - Validates response status and boundaries
 * - Access token retrieved from in-memory main process store (zero tokens in localStorage)
 * - Automatic token rotation retry on 401
 * - Standardized ApiError and loading model
 */

import type {
  BcamsApi, SyncBatchRequest, SyncBatchResponse,
  AdminUsersResponse, AdminUserItem,
  SessionCapturerResult, BackendCapturerCapabilityResponse,
  PaginatedClearancePasses, ClearancePass,
  BackendClearancePassesResponse, BackendClearancePassItem,
  CreateDeviceEnrollmentCodePayload, BackendDeviceEnrollmentCodeResponse, DeviceEnrollmentCodeResult,
  CourseOfferingRoster,
} from './types';
import constants from '../../electron/config/api-origin.constants.json';

const DEFAULT_DEV_API_ORIGIN = constants.DEFAULT_DEV_API_ORIGIN;
import type {
  User, Department, Course, CourseOffering, Student, AcademicEnrollment,
  Lecturer, Staff, Session, AttendanceEvent, ClockEvent, DailyClockRecord,
  Device, Policy, AuditEntry, FingerEnrollment, SyncState,
  AcademicSession, BulkProgressionPreview, BulkProgressionResult,
} from '@/types';

/**
 * Authoritative client request headers allow-list strictly aligned with backend CORS allowedHeaders.
 * Headers not in this allow-list are strictly filtered out to prevent CORS preflight rejection.
 */
export const ALLOWED_API_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-Request-Id',
  'X-Device-Id',
  'X-Device-Signature',
  'X-Bcams-Signature',
  'X-Bcams-Timestamp',
  'X-Bcams-Nonce',
  'X-Scanner-Serial',
  'X-Bcams-Scanner-Serial',
  'X-Client-Device-Id',
] as const;

export type AllowedApiHeader = typeof ALLOWED_API_HEADERS[number];

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function getClientApiBaseUrl(): string {
  const envUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_API_URL);
  return (envUrl || DEFAULT_DEV_API_ORIGIN).replace(/\/$/, '');
}

const TITLE_PREFIX_REGEX = /^(Prof\.?|Professor|Dr\.?|Doctor|Engr\.?|Engineer|Arch\.?|Architect|Barr\.?|Barrister|Pharm\.?|Pharmacist|Mr\.?|Mrs\.?|Ms\.?|Miss|Rev\.?|Reverend|Pastor|Chief)\s+/i;

function cleanNameAndExtractTitle(name?: string | null) {
  if (!name || !name.trim()) return { cleanName: '', title: undefined };
  const trimmed = name.trim();
  const match = trimmed.match(TITLE_PREFIX_REGEX);
  if (match) {
    return {
      cleanName: trimmed.slice(match[0].length).trim(),
      title: match[1].trim(),
    };
  }
  return { cleanName: trimmed, title: undefined };
}

export class RealApiClient implements BcamsApi {
  private baseUrl: string;
  private refreshPromise: Promise<any> | null = null;
  private fallbackToken: string | null = null;

  constructor(baseUrl?: string) {
    this.baseUrl = (baseUrl || getClientApiBaseUrl()).replace(/\/$/, '');
  }

  public setBaseUrl(url: string): void {
    this.baseUrl = url.replace(/\/$/, '');
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * Retrieves the current access token from the main process in-memory store.
   */
  private async getAccessToken(): Promise<string | null> {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.getAccessToken) {
      try {
        return await (window as any).bcamsDesktop.auth.getAccessToken();
      } catch {
        return this.fallbackToken;
      }
    }
    return this.fallbackToken;
  }

  /**
   * Identifies whether an endpoint is a device-capability route requiring
   * cryptographic device request signing.
   * User and public routes strictly do NOT attach device signing.
   */
  private isDeviceCapabilityRoute(endpoint: string): boolean {
    const ep = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    // User routes and public routes NEVER sign with device credentials
    if (
      ep.startsWith('/auth/') ||
      ep.startsWith('/users/') ||
      ep.startsWith('/admin/') ||
      ep.startsWith('/departments') ||
      ep.startsWith('/courses') ||
      ep.startsWith('/students') ||
      ep.startsWith('/lecturers') ||
      ep.startsWith('/staff') ||
      ep.startsWith('/academic-sessions') ||
      ep.startsWith('/policies') ||
      ep.startsWith('/reports') ||
      ep.startsWith('/audit') ||
      ep.startsWith('/review-queue') ||
      ep.startsWith('/dashboard')
    ) {
      return false;
    }

    // Explicit device-capability endpoints
    return (
      ep === '/sessions' ||
      ep.startsWith('/sessions/') ||
      ep.startsWith('/session-gate/') ||
      ep.startsWith('/gate/') ||
      ep.startsWith('/attendance/') ||
      ep.startsWith('/biometrics/') ||
      ep.startsWith('/sync/') ||
      ep.startsWith('/devices/heartbeat') ||
      ep.startsWith('/devices/calibration') ||
      ep.startsWith('/devices/enroll')
    );
  }

  /**
   * Cryptographically signs the request using the device private key.
   */
  private async signDeviceRequest(
    method: string,
    endpoint: string,
    body?: any
  ): Promise<Record<string, string>> {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.signRequest) {
      try {
        const timestamp = new Date().toISOString();
        let parsedBody = body;
        if (typeof body === 'string') {
          try {
            parsedBody = JSON.parse(body);
          } catch {
            parsedBody = body;
          }
        }

        const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');

        const result = await (window as any).bcamsDesktop.device.signRequest(
          method,
          endpoint,
          parsedBody,
          timestamp,
          nonce
        );

        if (result && result.signature) {
          return {
            'x-device-id': result.deviceId || '',
            'x-device-signature': result.signature,
            'x-bcams-signature': result.signature,
            'x-bcams-timestamp': timestamp,
            'x-bcams-nonce': nonce,
          };
        }
      } catch {
        // Device not enrolled or channel prohibited - continue without device signature
      }
    }
    return {};
  }

  private deriveActionTitle(endpoint: string, method = 'GET'): string {
    const cleanPath = endpoint.split('?')[0];
    if (cleanPath.includes('/hod')) return 'Head of Department Assignment';
    if (cleanPath.includes('/departments')) return `${method === 'POST' ? 'Create' : 'Update'} Department`;
    if (cleanPath.includes('/codes/bulk-issue')) return 'Bulk Issue Access Codes';
    if (cleanPath.includes('/codes/issue')) return 'Issue Single Access Code';
    if (cleanPath.includes('/revoke')) return 'Revoke Security Entity';
    if (cleanPath.includes('/capturer-capability') || cleanPath.includes('/session-capturer')) return 'Update Session Capturer Capability';
    if (cleanPath.includes('/devices') && (cleanPath.includes('/approve') || cleanPath.includes('/suspend'))) return 'Device Authorization Mutation';
    if (cleanPath.includes('/admin/users') || cleanPath.includes('/accounts')) return 'Administrative Account Modification';
    if (cleanPath.includes('/policies')) return 'Update Institutional Policy';
    if (cleanPath.includes('/academic-sessions')) return `${method === 'POST' ? 'Establish' : 'Update'} Academic Session`;
    if (cleanPath.includes('/progression')) return 'Execute Bulk Progression';
    return 'Sensitive Administrative Action';
  }

  /**
   * Dispatches an HTTP request with authentication, boundary validation, and 401 retry.
   */
  private async request<T>(
    endpoint: string,
    options: RequestInit = {},
    isRetry = false
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const token = await this.getAccessToken();
    const isDeviceCapability = this.isDeviceCapabilityRoute(endpoint);
    const deviceHeaders = isDeviceCapability
      ? await this.signDeviceRequest(options.method || 'GET', endpoint, options.body)
      : {};

    const rawHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...deviceHeaders,
      ...((options.headers as Record<string, string>) || {}),
    };

    if (token) {
      rawHeaders['Authorization'] = `Bearer ${token}`;
    }

    // Filter headers to strictly send only headers in ALLOWED_API_HEADERS (case-insensitive check)
    const allowedSet = new Set(ALLOWED_API_HEADERS.map((h) => h.toLowerCase()));
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawHeaders)) {
      if (allowedSet.has(key.toLowerCase()) && value !== undefined && value !== null) {
        headers[key] = String(value);
      }
    }

    let response: Response;
    try {
      response = await fetch(url, { ...options, headers });
    } catch (err) {
      throw new ApiError(
        0,
        'NETWORK_ERROR',
        err instanceof Error ? err.message : 'Network connection failed'
      );
    }

    // Handle 401 Unauthorized
    if (response.status === 401) {
      let errorBody: any = null;
      try {
        const cloned = response.clone();
        errorBody = await cloned.json();
      } catch { }

      if (errorBody?.code === 'DEVICE_NOT_FOUND') {
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.reportUnknown) {
          try {
            await (window as any).bcamsDesktop.device.reportUnknown({
              code: 'DEVICE_NOT_FOUND',
              message: errorBody?.message || 'Device not found on server',
            });
          } catch {
            // Ignore IPC error if bridge unavailable
          }
        }
        throw new ApiError(401, 'DEVICE_NOT_FOUND', errorBody?.message || 'Device not found on server', errorBody);
      }

      const isSuperseded =
        errorBody?.code === 'SESSION_SUPERSEDED' ||
        errorBody?.message === 'This account was signed in on another device' ||
        (typeof errorBody?.message === 'string' && errorBody.message.includes('signed in on another device'));

      if (isSuperseded) {
        // D1: On SESSION_SUPERSEDED, from any call including refresh, sign out at once without refreshing
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.clearTokens) {
          try {
            (window as any).bcamsDesktop.auth.clearTokens();
          } catch { }
        }
        try {
          const authStore = (await import('@/stores/auth-store')).useAuthStore.getState();
          authStore.logout('This account was signed in on another device');
        } catch { }
        throw new ApiError(401, 'SESSION_SUPERSEDED', 'This account was signed in on another device', errorBody);
      }

      // Handle 401 Unauthorized with single token rotation retry (only if NOT superseded and not login/refresh/unlock/mfa)
      if (!isRetry && !endpoint.startsWith('/auth/login') && !endpoint.startsWith('/auth/refresh') && !endpoint.startsWith('/auth/session-unlock') && !endpoint.startsWith('/auth/mfa/')) {
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.refreshToken) {
          try {
            if (!this.refreshPromise) {
              this.refreshPromise = (async () => {
                try {
                  return await (window as any).bcamsDesktop.auth.refreshToken();
                } finally {
                  this.refreshPromise = null;
                }
              })();
            }
            await this.refreshPromise;
            return this.request<T>(endpoint, options, true);
          } catch (rotateErr: any) {
            const isRotateSuperseded = rotateErr?.message && (
              rotateErr.message.includes('SESSION_SUPERSEDED') ||
              rotateErr.message.includes('signed in on another device')
            );
            if (isRotateSuperseded) {
              try {
                const authStore = (await import('@/stores/auth-store')).useAuthStore.getState();
                authStore.logout('This account was signed in on another device');
              } catch { }
              throw new ApiError(401, 'SESSION_SUPERSEDED', 'This account was signed in on another device');
            }
            // Rotation failed or refresh token expired
            throw new ApiError(401, 'UNAUTHORIZED', 'Session expired. Please log in again.');
          }
        }
      }
    }

    if (!response.ok) {
      let errorBody: any = null;
      try {
        errorBody = await response.json();
      } catch {
        errorBody = { message: response.statusText };
      }

      const message = Array.isArray(errorBody?.message)
        ? errorBody.message.join('; ')
        : errorBody?.message || errorBody?.error || `HTTP ${response.status} Error`;

      // Centralized Step-Up Re-Authentication Interception (Section 2.2)
      if (response.status === 403 && !isRetry) {
        const isStepUp =
          errorBody?.error === 'STEP_UP_REQUIRED' ||
          errorBody?.error === 'STEP_UP_EXPIRED' ||
          (typeof message === 'string' && message.toLowerCase().includes('step-up'));

        if (isStepUp) {
          try {
            const { useAuthStore } = await import('@/stores/auth-store');
            const authStore = useAuthStore.getState();
            const actionTitle = this.deriveActionTitle(endpoint, options.method);
            const stepUpToken = await authStore.requestStepUp(actionTitle);
            if (stepUpToken) {
              return this.request<T>(endpoint, options, true);
            }
          } catch (stepUpErr: any) {
            throw new ApiError(
              403,
              'STEP_UP_CANCELLED',
              stepUpErr?.message || 'Step-up authentication cancelled',
              errorBody,
            );
          }
        }
      }

      if (errorBody?.code === 'DEVICE_NOT_FOUND') {
        if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.reportUnknown) {
          try {
            await (window as any).bcamsDesktop.device.reportUnknown({
              code: 'DEVICE_NOT_FOUND',
              message: typeof message === 'string' ? message : 'Device not found on server',
            });
          } catch {
            // Ignore IPC error if bridge unavailable
          }
        }
      }

      const code = errorBody?.code || (response.status === 401 ? 'UNAUTHORIZED' : response.status === 403 ? 'FORBIDDEN' : 'API_ERROR');
      throw new ApiError(response.status, code, message, errorBody);
    }

    // Boundary validation: ensure 204 or empty response handled gracefully
    if (response.status === 204) {
      return {} as T;
    }

    try {
      return await response.json();
    } catch {
      return {} as T;
    }
  }

  // ─── AUTHENTICATION ENDPOINTS ────────────────────────────────────────────

  async login(credentials: {
    usernameOrEmail: string;
    password: string;
    totpCode?: string;
    recoveryCode?: string;
  }): Promise<{
    accessToken?: string;
    refreshToken?: string;
    mfaRequired?: boolean;
    user?: any;
  }> {
    const res = await this.request<any>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });

    if (res.accessToken && res.refreshToken) {
      this.fallbackToken = res.accessToken;
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.storeTokens) {
        await (window as any).bcamsDesktop.auth.storeTokens(res.accessToken, res.refreshToken);
      }
    } else if (res.accessToken) {
      // MFA enrollment session (restricted token)
      this.fallbackToken = res.accessToken;
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.setAccessToken) {
        await (window as any).bcamsDesktop.auth.setAccessToken(res.accessToken);
      }
    }

    return res;
  }

  async logout(): Promise<void> {
    this.fallbackToken = null;
    try {
      await this.request('/auth/logout', { method: 'POST', body: JSON.stringify({}) });
    } catch {
      // Best-effort remote logout notification to server
    }
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.clearTokens) {
      await (window as any).bcamsDesktop.auth.clearTokens();
    }
  }

  async getCurrentUser(): Promise<User> {
    const res = await this.request<any>('/auth/me');
    const fullName = res.fullName || `${res.person?.firstName || res.firstName || ''} ${res.person?.lastName || res.lastName || ''}`.trim() || res.username || res.email;
    return {
      id: res.id,
      username: res.username,
      email: res.email || res.person?.email || '',
      fullName,
      role: (res.role || 'staff').toLowerCase(),
      departmentId: res.person?.departmentId || res.departmentId,
      departmentName: res.person?.department?.name || res.departmentName,
      staffId: res.person?.staff?.id || res.staffId,
      staffPersonId: res.person?.id || res.staffPersonId,
      matricNumber: res.person?.student?.matricNumber,
      captureCapability: (res.captureCapability === 'session_capture' || res.person?.student?.isSessionCapturer || res.person?.student?.captureCapability) ? 'session_capture' : undefined,
      isLecturer: Boolean(res.person?.lecturer || res.isLecturer),
      isHOD: Boolean(res.role?.toUpperCase() === 'HOD' || res.isHOD),
    };
  }

  async redeemCode(payload: { identifier: string; code?: string; activationCode?: string; password?: string; newPassword?: string }): Promise<{ message: string; accountId: string; username: string }> {
    const pwd = payload.password || payload.newPassword || '';
    const code = payload.activationCode || payload.code || '';
    return this.request('/auth/activate-code', {
      method: 'POST',
      body: JSON.stringify({
        identifier: payload.identifier.trim(),
        activationCode: code,
        password: pwd,
      }),
    });
  }

  async issueCode(payload: { accountId?: string; personId?: string; username?: string; role?: string }): Promise<{ accountId: string; username: string; displayUsername?: string; identifier?: string; role: string; status: string; isReset: boolean; code: string; expiresAt: string }> {
    return this.request('/auth/codes/issue', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async searchCandidates(params: {
    q?: string;
    role?: string;
    departmentId?: string;
    status?: string;
    onlyInvited?: boolean;
    page?: number;
    limit?: number;
  }): Promise<{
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
  }> {
    const qs = new URLSearchParams();
    if (params.q) qs.append('q', params.q);
    if (params.role && params.role !== 'ALL') qs.append('role', params.role);
    if (params.departmentId) qs.append('departmentId', params.departmentId);
    if (params.status && params.status !== 'ALL') qs.append('status', params.status);
    if (params.onlyInvited) qs.append('onlyInvited', 'true');
    if (params.page) qs.append('page', String(params.page));
    if (params.limit) qs.append('limit', String(params.limit));
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return this.request(`/auth/codes/candidates${query}`);
  }

  async bulkIssueCodes(payload: { accountIds: string[]; departmentId?: string; role?: string; onlyInvited?: boolean }): Promise<{ count: number; replacedCount?: number; results: Array<{ accountId: string; username: string; identifier: string; code: string; expiresAt: string; status: string }> }> {
    return this.request('/auth/codes/bulk-issue', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async sessionUnlock(password: string): Promise<{ accessToken: string }> {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.sessionUnlock) {
      const res = await (window as any).bcamsDesktop.auth.sessionUnlock(password);
      if (res?.accessToken) {
        return { accessToken: res.accessToken };
      }
      return { accessToken: '' };
    }

    const res = await this.request<{ accessToken: string }>('/auth/session-unlock', {
      method: 'POST',
      body: JSON.stringify({ password, refreshToken: 'active-session-token' }),
    });
    if (res?.accessToken && typeof window !== 'undefined') {
      if ((window as any).bcamsDesktop?.auth?.storeTokens) {
        try {
          await (window as any).bcamsDesktop.auth.storeTokens(res.accessToken, '');
        } catch { }
      } else if ((window as any).bcamsDesktop?.auth?.setAccessToken) {
        try {
          await (window as any).bcamsDesktop.auth.setAccessToken(res.accessToken);
        } catch { }
      }
    }
    return res;
  }

  async stepUp(password: string, totpCode?: string): Promise<{ stepUpToken: string; expiresAt: number }> {
    const res = await this.request<{ stepUpToken: string; expiresAt: number }>('/auth/step-up', {
      method: 'POST',
      body: JSON.stringify({ password, totpCode }),
    });
    if (res?.stepUpToken) {
      this.fallbackToken = res.stepUpToken;
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.setAccessToken) {
        try {
          await (window as any).bcamsDesktop.auth.setAccessToken(res.stepUpToken);
        } catch {
          // Safe fallback in mock or non-Electron test environments
        }
      }
    }
    return res;
  }

  async setupMfa(): Promise<{ secret: string; otpauthUrl: string; recoveryCodes: string[] }> {
    return this.request('/auth/mfa/setup', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async confirmMfa(totpCode: string): Promise<{ message: string; accessToken?: string; refreshToken?: string; user?: any }> {
    const res = await this.request<any>('/auth/mfa/confirm', {
      method: 'POST',
      body: JSON.stringify({ totpCode }),
    });

    if (res.accessToken && res.refreshToken) {
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.storeTokens) {
        await (window as any).bcamsDesktop.auth.storeTokens(res.accessToken, res.refreshToken);
      }
    }

    return res;
  }

  // ─── DASHBOARD ENDPOINTS ────────────────────────────────────────────────

  async getDashboardStats(scope?: {
    departmentId?: string;
    isInstitutionWide?: boolean;
    lecturerId?: string;
    academicSession?: string;
  }): Promise<Record<string, any>> {
    const params = new URLSearchParams();
    if (scope?.departmentId) params.append('departmentId', scope.departmentId);
    if (scope?.isInstitutionWide) params.append('isInstitutionWide', 'true');
    if (scope?.lecturerId) params.append('lecturerId', scope.lecturerId);
    if (scope?.academicSession) params.append('academicSession', scope.academicSession);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/dashboard/stats${qs}`);
  }

  // ─── DEPARTMENTS ────────────────────────────────────────────────────────

  async getDepartments(): Promise<Department[]> {
    const raw = await this.request<any[]>('/departments');
    return (raw || []).map((d: any) => ({
      ...d,
      hodId: d.hodId || d.hod?.id,
      hodName: d.hodName || d.hod?.fullName || (d.hod ? `${d.hod.title ? `${d.hod.title} ` : ''}${d.hod.fullName}` : undefined),
      hodStaffId: d.hodStaffId || d.hod?.staffNumber || d.hod?.staffId,
      studentCount: d.studentCount ?? d._count?.students ?? 0,
      lecturerCount: d.lecturerCount ?? d._count?.lecturers ?? 0,
      staffCount: d.staffCount ?? d._count?.staff ?? 0,
      courseCount: d.courseCount ?? d._count?.courses ?? 0,
    }));
  }

  async getDepartment(id: string): Promise<Department> {
    const d = await this.request<any>(`/departments/${id}`);
    return {
      ...d,
      hodId: d.hodId || d.hod?.id,
      hodName: d.hodName || d.hod?.fullName || (d.hod ? `${d.hod.title ? `${d.hod.title} ` : ''}${d.hod.fullName}` : undefined),
      hodStaffId: d.hodStaffId || d.hod?.staffNumber || d.hod?.staffId,
      studentCount: d.studentCount ?? d._count?.students ?? 0,
      lecturerCount: d.lecturerCount ?? d._count?.lecturers ?? 0,
      staffCount: d.staffCount ?? d._count?.staff ?? 0,
      courseCount: d.courseCount ?? d._count?.courses ?? 0,
    };
  }

  async createDepartment(department: Partial<Department>): Promise<Department> {
    const payload = {
      name: department.name?.trim(),
      code: department.code?.trim().toUpperCase(),
      faculty: department.faculty?.trim() || undefined,
      finalLevel: department.finalLevel,
      levels: department.levels,
    };
    return this.request('/departments', { method: 'POST', body: JSON.stringify(payload) });
  }

  async updateDepartment(id: string, updates: Partial<Department>): Promise<Department> {
    const payload: Record<string, any> = {
      name: updates.name,
      faculty: updates.faculty,
    };
    if (updates.finalLevel !== undefined) payload.finalLevel = updates.finalLevel;
    if (updates.levels !== undefined) payload.levels = updates.levels;
    return this.request(`/departments/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
  }

  // ─── COURSES ────────────────────────────────────────────────────────────

  async getCourses(departmentId?: string, lecturerId?: string, academicSession?: string): Promise<Course[]> {
    const params = new URLSearchParams();
    if (departmentId) params.append('departmentId', departmentId);
    if (lecturerId) params.append('lecturerId', lecturerId);
    if (academicSession && academicSession !== 'all') params.append('academicSession', academicSession);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.request<any[]>(`/courses${qs}`);
    return (res || []).map((c) => ({
      ...c,
      creditUnits: c.creditUnits ?? c.unit ?? 1,
      status: c.status ?? (c.isActive === false ? 'archived' : 'active'),
      departmentName: c.departmentName ?? c.department?.name ?? '',
      level: c.level !== undefined && c.level !== null ? Number(c.level) : null,
      semester: c.semester !== undefined && c.semester !== null ? Number(c.semester) : null,
      academicSession: c.academicSession || null,
      isOfferedInSession: c.isOfferedInSession !== undefined ? Boolean(c.isOfferedInSession) : Boolean(c.academicSession),
    }));
  }

  async getCourseOfferings(departmentId?: string, lecturerId?: string): Promise<CourseOffering[]> {
    const params = new URLSearchParams();
    if (departmentId) params.append('departmentId', departmentId);
    if (lecturerId) params.append('lecturerId', lecturerId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.request<any[]>(`/course-offerings${qs}`);
    return (res || []).map((o: any) => ({
      ...o,
      id: o.id,
      courseId: o.courseId || o.course?.id || '',
      courseCode: o.courseCode || o.course?.code || '',
      courseTitle: o.courseTitle || o.course?.title || '',
      academicSession: o.academicSession || o.academicSessionRef?.name || '',
      semester: o.semester ?? o.course?.semester ?? 1,
      level: o.level ?? o.course?.level ?? null,
      creditUnits: o.creditUnits ?? o.course?.unit ?? o.course?.creditUnits ?? 1,
      departmentId: o.departmentId || o.course?.departmentId || '',
      departmentName: o.departmentName || o.course?.department?.name || '',
      enrolledStudents: o._count?.enrollments ?? o.enrolledStudents ?? 0,
      primaryLecturerId: o.primaryLecturerId || '',
      primaryLecturerName: o.primaryLecturerName || '',
      assignedLecturers: o.assignedLecturers || [],
      approvedVenue: o.approvedVenue || '',
      geofenceRadius: o.geofenceRadius ?? 200,
    }));
  }

  async getEligibleCoursesForStudent(studentId: string): Promise<CourseOffering[]> {
    return this.getStudentCourseEnrollments(studentId);
  }

  async getStudentCourseEnrollments(studentId: string): Promise<CourseOffering[]> {
    const res = await this.request<any[]>(`/students/${studentId}/eligible-courses`);
    return (res || []).map((o: any) => ({
      ...o,
      id: o.id,
      courseId: o.courseId || o.course?.id || '',
      courseCode: o.courseCode || o.course?.code || '',
      courseTitle: o.courseTitle || o.course?.title || '',
      academicSession: o.academicSession || o.academicSessionRef?.name || '',
      semester: o.semester ?? o.course?.semester ?? 1,
      level: o.level ?? o.course?.level ?? null,
      creditUnits: o.creditUnits ?? o.course?.unit ?? o.course?.creditUnits ?? 1,
      departmentId: o.departmentId || o.course?.departmentId || '',
      departmentName: o.departmentName || o.course?.department?.name || '',
      enrolledStudents: o._count?.enrollments ?? o.enrolledStudents ?? 0,
      primaryLecturerId: o.primaryLecturerId || '',
      primaryLecturerName: o.primaryLecturerName || '',
      assignedLecturers: o.assignedLecturers || [],
      approvedVenue: o.approvedVenue || '',
      geofenceRadius: o.geofenceRadius ?? 200,
    }));
  }

  async getCourseOfferingRoster(offeringId: string): Promise<CourseOfferingRoster> {
    return this.request<CourseOfferingRoster>(`/course-offerings/${offeringId}/roster`);
  }

  async enrollStudentInCourse(offeringId: string, studentId: string, type: 'CORE' | 'ELECTIVE' = 'CORE'): Promise<any> {
    return this.request(`/course-offerings/${offeringId}/enrollments`, {
      method: 'POST',
      body: JSON.stringify({ studentIds: [studentId], type }),
    });
  }

  async unenrollStudentFromCourse(offeringId: string, studentId: string): Promise<any> {
    return this.request(`/course-offerings/${offeringId}/enrollments/${studentId}`, {
      method: 'DELETE',
    });
  }

  async createCourse(course: Partial<Course>): Promise<Course> {
    const payload: any = {
      code: course.code,
      title: course.title,
      unit: (course as any).unit ?? course.creditUnits ?? 1,
      departmentId: course.departmentId,
      isGeneral: course.isGeneral ?? false,
    };
    if (course.level !== undefined && course.level !== null) payload.level = Number(course.level);
    if (course.semester !== undefined && course.semester !== null) payload.semester = String(course.semester);

    const res = await this.request<any>('/courses', { method: 'POST', body: JSON.stringify(payload) });
    return {
      ...res,
      creditUnits: res.creditUnits ?? res.unit ?? 1,
      status: res.status ?? (res.isActive === false ? 'archived' : 'active'),
      departmentName: res.departmentName ?? res.department?.name ?? '',
      level: res.level !== undefined && res.level !== null ? Number(res.level) : (course.level !== undefined ? Number(course.level) : null),
      semester: res.semester !== undefined && res.semester !== null ? Number(res.semester) : (course.semester !== undefined ? Number(course.semester) : null),
      academicSession: res.academicSession ?? (course as any).academicSession ?? null,
      isOfferedInSession: res.isOfferedInSession !== undefined ? Boolean(res.isOfferedInSession) : Boolean(res.level && res.semester),
    };
  }

  async updateCourse(id: string, updates: Partial<Course> | any): Promise<Course> {
    const payload: any = {};
    if (updates.title !== undefined) payload.title = updates.title;
    if (updates.creditUnits !== undefined || updates.unit !== undefined) {
      payload.unit = updates.unit ?? updates.creditUnits;
    }
    if (updates.isGeneral !== undefined) payload.isGeneral = updates.isGeneral;
    if (updates.isActive !== undefined) {
      payload.isActive = updates.isActive;
    } else if (updates.status !== undefined) {
      payload.isActive = updates.status === 'active';
    }
    if (updates.level !== undefined && updates.level !== null) payload.level = Number(updates.level);
    if (updates.semester !== undefined && updates.semester !== null) payload.semester = String(updates.semester);

    const res = await this.request<any>(`/courses/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    return {
      ...res,
      creditUnits: res.creditUnits ?? res.unit ?? 1,
      status: res.status ?? (res.isActive === false ? 'archived' : 'active'),
      departmentName: res.departmentName ?? res.department?.name ?? '',
      level: res.level !== undefined && res.level !== null ? Number(res.level) : (updates.level !== undefined ? Number(updates.level) : null),
      semester: res.semester !== undefined && res.semester !== null ? Number(res.semester) : (updates.semester !== undefined ? Number(updates.semester) : null),
      isOfferedInSession: res.isOfferedInSession !== undefined ? Boolean(res.isOfferedInSession) : Boolean(res.offeringId),
    };
  }

  async bulkImportCourses(records: any[]): Promise<{ importedCount: number; errors: any[] }> {
    return this.request('/courses/bulk-import', { method: 'POST', body: JSON.stringify({ records }) });
  }

  async assignLecturerToCourse(
    courseId: string,
    lecturerIdOrPayload: string | { primaryLecturerId?: string; primaryLecturerName?: string; substituteLecturerId?: string; substituteLecturerName?: string },
    isPrimary?: boolean,
    isSubstitute?: boolean
  ): Promise<Course> {
    const payload = typeof lecturerIdOrPayload === 'string'
      ? { lecturerId: lecturerIdOrPayload, isPrimary, isSubstitute }
      : lecturerIdOrPayload;
    return this.request(`/courses/${courseId}/assign-lecturer`, { method: 'POST', body: JSON.stringify(payload) });
  }

  // ─── PEOPLE (STUDENTS) ──────────────────────────────────────────────────

  async getStudents(departmentId?: string): Promise<Student[]> {
    const qs = departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : '';
    const res = await this.request<any[]>(`/students${qs}`);
    return (res || []).map((s) => ({
      ...s,
      captureCapability:
        s.captureCapability === true || s.captureCapability === 'session_capture'
          ? 'session_capture'
          : undefined,
      biometricStatus: s.biometricStatus || 'not_enrolled',
      enrolledFingers: s.enrolledFingers ?? 0,
    }));
  }

  async getStudent(id: string): Promise<Student> {
    const res = await this.request<any>(`/students/${id}`);
    return {
      ...res,
      captureCapability:
        res.captureCapability === true || res.captureCapability === 'session_capture'
          ? 'session_capture'
          : undefined,
      biometricStatus: res.biometricStatus || 'not_enrolled',
      enrolledFingers: res.enrolledFingers ?? 0,
    };
  }

  async createStudent(student: Partial<Student>): Promise<Student> {
    const sAny = student as any;
    const { cleanName } = cleanNameAndExtractTitle(student.fullName);
    const parts = cleanName.split(/\s+/).filter(Boolean);
    let first = sAny.firstName || parts[0] || 'Student';
    let middle = sAny.middleName;
    let last = sAny.lastName || '';
    if (!sAny.firstName && !sAny.lastName) {
      if (parts.length === 2) {
        last = parts[1];
      } else if (parts.length >= 3) {
        middle = middle || parts.slice(1, -1).join(' ');
        last = parts[parts.length - 1];
      } else {
        last = parts[0] || 'Enrollee';
      }
    }
    const payload = {
      matricNumber: student.matricNumber?.trim().toUpperCase(),
      fullName: student.fullName,
      firstName: first,
      middleName: middle || undefined,
      lastName: last || 'Enrollee',
      departmentId: student.departmentId,
      level: Number(student.level) || 100,
      email: sAny.email || sAny.contactEmail,
      phone: sAny.phone || sAny.contactPhone,
      programme: student.programme || sAny.currentProgramme,
      currentProgramme: sAny.currentProgramme || student.programme,
    };
    return this.request('/students', { method: 'POST', body: JSON.stringify(payload) });
  }

  async updateStudent(id: string, updates: Partial<Student>): Promise<Student> {
    return this.request(`/students/${id}`, { method: 'PATCH', body: JSON.stringify(updates) });
  }

  async previewStudentBulkImport(csvText: string): Promise<{
    totalRows: number;
    validCount: number;
    errorCount: number;
    errors: Array<{ row: number; matricNumber?: string; reason: string }>;
    preview: Array<Record<string, any>>;
    writesExecuted: number;
  }> {
    return this.request('/registry/bulk/students/preview', {
      method: 'POST',
      body: JSON.stringify({ csvText }),
    });
  }

  async bulkImportStudents(records: any[]): Promise<{ importedCount: number; updatedEnrollments: number; errors: any[]; skippedCount?: number; skippedRows?: any[] }> {
    return this.request('/students/bulk-import', { method: 'POST', body: JSON.stringify({ records }) });
  }

  async assignSessionCapturer(studentId: string, assign: boolean): Promise<SessionCapturerResult> {
    const res = await this.request<BackendCapturerCapabilityResponse>(`/students/${studentId}/capturer-capability`, {
      method: 'POST',
      body: JSON.stringify({ enabled: assign }),
    });
    return {
      student: {
        id: res.id || studentId,
        fullName: res.fullName || 'Student',
        matricNumber: res.matricNumber || '',
        captureCapability: res.captureCapability ? 'session_capture' : null,
      },
      activationCode: res.code ?? null,
      expiresAt: res.expiresAt ?? null,
      accountStatus: res.accountStatus,
      sessionsRevoked: res.sessionsRevoked,
    };
  }

  // ─── ACADEMIC ENROLLMENTS ───────────────────────────────────────────────

  async getAcademicEnrollments(studentId?: string, departmentId?: string): Promise<AcademicEnrollment[]> {
    const params = new URLSearchParams();
    if (studentId) params.append('studentId', studentId);
    if (departmentId) params.append('departmentId', departmentId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.request<any[]>(`/academic-enrollments${qs}`);
    return (res || []).map((e) => ({
      ...e,
      academicSession: typeof e.academicSession === 'object' && e.academicSession !== null
        ? e.academicSession.name
        : (e.academicSession || e.academicSessionRef?.name || ''),
      academicSessionId: e.academicSessionId || (typeof e.academicSession === 'object' ? e.academicSession?.id : undefined),
      programme: e.programme ?? e.student?.currentProgramme ?? undefined,
      departmentName: e.departmentName ?? e.student?.department?.name ?? undefined,
    }));
  }

  // ─── ACADEMIC SESSIONS & PROGRESSION ────────────────────────────────────

  async getAcademicSessions(): Promise<AcademicSession[]> {
    return this.request('/academic-sessions');
  }

  async createAcademicSession(session: Partial<AcademicSession>): Promise<AcademicSession> {
    return this.request('/academic-sessions', { method: 'POST', body: JSON.stringify(session) });
  }

  async updateAcademicSession(id: string, updates: Partial<AcademicSession>): Promise<AcademicSession> {
    return this.request(`/academic-sessions/${id}`, { method: 'PATCH', body: JSON.stringify(updates) });
  }

  async setCurrentAcademicSession(id: string, semester?: 1 | 2): Promise<AcademicSession> {
    return this.request(`/academic-sessions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isCurrent: true, ...(semester ? { semester } : {}) }),
    });
  }

  async previewBulkProgression(fromSessionId: string, toSessionId?: string | number, departmentId?: string): Promise<BulkProgressionPreview> {
    const payload = typeof toSessionId === 'number'
      ? { fromSessionId, toSessionId: fromSessionId, departmentId, targetSemester: toSessionId }
      : { fromSessionId, toSessionId: toSessionId || fromSessionId, departmentId };
    const res = await this.request<BulkProgressionPreview>('/academics/progression/preview', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return {
      ...res,
      students: (res?.students || []).map((item) => ({
        ...item,
        previousLevel: item.previousLevel ?? item.currentLevel,
        newLevel: item.newLevel ?? item.targetLevel,
        currentLevel: item.currentLevel ?? item.previousLevel,
        targetLevel: item.targetLevel ?? item.newLevel,
      })),
    };
  }

  async executeBulkProgression(fromSessionId: string, toSessionId?: string | number, idempotencyKey?: string, departmentId?: string): Promise<BulkProgressionResult> {
    const actualToSessionId = typeof toSessionId === 'number' ? fromSessionId : (toSessionId || fromSessionId);
    const actualKey = idempotencyKey || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `prog-${Date.now()}`);
    const payload: any = {
      fromSessionId,
      toSessionId: actualToSessionId,
      idempotencyKey: actualKey,
      departmentId,
    };
    if (typeof toSessionId === 'number') {
      payload.targetSemester = toSessionId;
    }
    return this.request('/academics/progression/execute', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ─── LECTURERS & STAFF ──────────────────────────────────────────────────

  async getLecturers(departmentId?: string): Promise<Lecturer[]> {
    const qs = departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : '';
    const res = await this.request<any[]>(`/lecturers${qs}`);
    return (res || []).map((l) => ({
      ...l,
      staffId: l.staffNumber || l.staffId,
      departmentId: l.departmentId || l.staff?.departmentId || l.department?.id,
      departmentName: l.departmentName || l.department?.name || l.staff?.department?.name || 'Department',
      assignedCourses: l.assignedCourses || [],
      biometricStatus: l.biometricStatus || 'not_enrolled',
      enrolledFingers: l.enrolledFingers ?? 0,
    }));
  }

  async getLecturer(id: string): Promise<Lecturer> {
    const res = await this.request<any>(`/lecturers/${id}`);
    return {
      ...res,
      staffId: res.staffNumber || res.staffId,
      departmentId: res.departmentId || res.staff?.departmentId || res.department?.id,
      departmentName: res.departmentName || res.department?.name || res.staff?.department?.name || 'Department',
      assignedCourses: res.assignedCourses || [],
      biometricStatus: res.biometricStatus || 'not_enrolled',
      enrolledFingers: res.enrolledFingers ?? 0,
    };
  }

  async createLecturer(lecturer: Partial<Lecturer> & Record<string, any>): Promise<Lecturer> {
    const { cleanName, title: extractedTitle } = cleanNameAndExtractTitle(lecturer.fullName);
    const parts = cleanName.split(/\s+/).filter(Boolean);
    let first = lecturer.firstName || parts[0] || 'Lecturer';
    let middle = (lecturer as any).middleName;
    let last = lecturer.lastName || '';
    if (!lecturer.firstName && !lecturer.lastName) {
      if (parts.length === 2) {
        last = parts[1];
      } else if (parts.length >= 3) {
        middle = middle || parts.slice(1, -1).join(' ');
        last = parts[parts.length - 1];
      } else {
        last = parts[0] || 'Academic';
      }
    }
    const payload = {
      firstName: first,
      middleName: middle || undefined,
      lastName: last || 'Academic',
      fullName: lecturer.fullName,
      staffNumber: lecturer.staffNumber || (lecturer as any).staffId,
      departmentId: lecturer.departmentId,
      title: lecturer.title || (lecturer as any).designation || extractedTitle || 'Lecturer',
      email: lecturer.email || (lecturer as any).contactEmail,
      contactEmail: (lecturer as any).contactEmail || lecturer.email,
      phone: lecturer.phone || (lecturer as any).contactPhone,
      contactPhone: (lecturer as any).contactPhone || lecturer.phone,
      gender: (lecturer as any).gender,
    };
    const res = await this.request<any>('/lecturers', { method: 'POST', body: JSON.stringify(payload) });
    return {
      ...res,
      staffId: res.staffNumber || res.staffId,
      biometricStatus: res.biometricStatus || 'not_enrolled',
      enrolledFingers: res.enrolledFingers ?? 0,
      assignedCourses: res.assignedCourses || [],
    };
  }

  async updateLecturer(id: string, updates: Partial<Lecturer>): Promise<Lecturer> {
    const res = await this.request<any>(`/lecturers/${id}`, { method: 'PATCH', body: JSON.stringify(updates) });
    return {
      ...res,
      staffId: res.staffNumber || res.staffId,
      departmentId: res.departmentId || updates.departmentId,
      departmentName: res.departmentName || res.department?.name,
      biometricStatus: res.biometricStatus || 'not_enrolled',
      enrolledFingers: res.enrolledFingers ?? 0,
      assignedCourses: res.assignedCourses || [],
    };
  }

  async linkStaffToLecturer(staffId: string, lecturerData: Partial<Lecturer>): Promise<Lecturer> {
    const payload = {
      departmentId: lecturerData.departmentId,
      title: lecturerData.title || (lecturerData as any).designation || 'Lecturer',
    };
    return this.request(`/staff/${staffId}/link-lecturer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async bulkImportLecturers(records: any[]): Promise<{ importedCount: number; errors: any[] }> {
    return this.request('/lecturers/bulk-import', { method: 'POST', body: JSON.stringify({ records }) });
  }

  async getStaff(departmentId?: string): Promise<Staff[]> {
    const qs = departmentId ? `?departmentId=${encodeURIComponent(departmentId)}` : '';
    const res = await this.request<any[]>(`/staff${qs}`);
    return (res || []).map((st) => ({
      ...st,
      biometricStatus: st.biometricStatus || 'not_enrolled',
      enrolledFingers: st.enrolledFingers ?? 0,
    }));
  }

  async getStaffMember(id: string): Promise<Staff> {
    const res = await this.request<any>(`/staff/${id}`);
    return {
      ...res,
      biometricStatus: res.biometricStatus || 'not_enrolled',
      enrolledFingers: res.enrolledFingers ?? 0,
    };
  }

  async createStaff(staff: Partial<Staff>): Promise<Staff> {
    const sAny = staff as any;
    const { cleanName } = cleanNameAndExtractTitle(staff.fullName);
    const parts = cleanName.split(/\s+/).filter(Boolean);
    let first = sAny.firstName || parts[0] || 'Staff';
    let middle = sAny.middleName;
    let last = sAny.lastName || '';
    if (!sAny.firstName && !sAny.lastName) {
      if (parts.length === 2) {
        last = parts[1];
      } else if (parts.length >= 3) {
        middle = middle || parts.slice(1, -1).join(' ');
        last = parts[parts.length - 1];
      } else {
        last = parts[0] || 'Member';
      }
    }
    const payload = {
      staffNumber: staff.staffNumber || sAny.staffId,
      staffId: sAny.staffId || staff.staffNumber,
      fullName: staff.fullName,
      firstName: first,
      middleName: middle || undefined,
      lastName: last || 'Member',
      departmentId: staff.departmentId,
      designation: staff.designation,
      staffType: staff.staffType,
      contactEmail: sAny.contactEmail || sAny.email,
      email: sAny.email || sAny.contactEmail,
      contactPhone: sAny.contactPhone || sAny.phone,
      phone: sAny.phone || sAny.contactPhone,
    };
    return this.request('/staff', { method: 'POST', body: JSON.stringify(payload) });
  }

  async updateStaff(id: string, updates: Partial<Staff>): Promise<Staff> {
    return this.request(`/staff/${id}`, { method: 'PATCH', body: JSON.stringify(updates) });
  }

  async bulkImportStaff(records: any[]): Promise<{ importedCount: number; errors: any[] }> {
    return this.request('/staff/bulk-import', { method: 'POST', body: JSON.stringify({ records }) });
  }

  async assignHOD(staffOrLecturerId: string, departmentId: string, remove?: boolean): Promise<any> {
    if (remove) {
      return this.request(`/departments/${departmentId}/hod`, {
        method: 'DELETE',
      });
    }
    return this.request(`/departments/${departmentId}/hod`, {
      method: 'POST',
      body: JSON.stringify({ lecturerId: staffOrLecturerId }),
    });
  }

  // ─── SESSIONS ───────────────────────────────────────────────────────────

  async getSessions(courseOfferingId?: string, lecturerId?: string): Promise<Session[]> {
    const params = new URLSearchParams();
    if (courseOfferingId) params.append('courseOfferingId', courseOfferingId);
    if (lecturerId) params.append('lecturerId', lecturerId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/sessions${qs}`);
  }

  async getSession(id: string): Promise<Session> {
    return this.request(`/sessions/${id}`);
  }

  async getEligibleOfferings(): Promise<any[]> {
    return this.request('/sessions/eligible-offerings');
  }

  async requestBiometricChallenge(payload: {
    purpose: 'SESSION_CREATE' | 'SESSION_CLOSE';
    lecturerId: string;
    courseOfferingId?: string;
    sessionId?: string;
  }): Promise<any> {
    return this.request('/sessions/biometric-challenge', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async verifyBiometricChallenge(payload: {
    challengeToken: string;
    eventId: string;
    probe: string;
    probeHash: string;
    claimedTime: string;
    signature: string;
    scannerSerial?: string;
    qualityScore?: number;
  }): Promise<any> {
    return this.request('/sessions/biometric-verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async createSession(session: Partial<Session> & Record<string, any>): Promise<Session> {
    return this.request('/sessions', { method: 'POST', body: JSON.stringify(session) });
  }

  async authorizeSession(sessionId: string, lecturerId: string): Promise<Session> {
    return this.request(`/sessions/${sessionId}/authorize`, {
      method: 'POST',
      body: JSON.stringify({ lecturerId }),
    });
  }

  async activateSession(sessionId: string): Promise<Session> {
    return this.request(`/sessions/${sessionId}/activate`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async closeSession(sessionId: string): Promise<Session> {
    return this.request(`/sessions/${sessionId}/close`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async closeSessionWithLecturer(
    sessionId: string,
    lecturerFingerprintId: string,
    biometricVerificationToken?: string
  ): Promise<{ success: boolean; session?: Session; error?: string }> {
    return this.request(`/sessions/${sessionId}/close-authorized`, {
      method: 'POST',
      body: JSON.stringify({
        lecturerFingerprintId,
        ...(biometricVerificationToken ? { biometricVerificationToken } : {}),
      }),
    });
  }

  // ─── ATTENDANCE ─────────────────────────────────────────────────────────

  async getAttendanceEvents(sessionId: string): Promise<AttendanceEvent[]> {
    try {
      return await this.request(`/sessions/${sessionId}/attendance`);
    } catch {
      return await this.request(`/attendance/sessions/${sessionId}`);
    }
  }

  async submitAttendanceCapture(event: Partial<AttendanceEvent> | any): Promise<AttendanceEvent> {
    let payload = event;
    // Reconcile flat payload into canonical SyncEventEnvelopeDto if raw flat capture passed
    if (!event.signature || !event.eventId) {
      const now = new Date().toISOString();
      const eventId = event.id || (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `att-${Date.now()}`);
      payload = {
        eventId,
        eventType: 'ATTENDANCE_CAPTURE',
        deviceSequenceNumber: event.deviceSequenceNumber || 1,
        previousEventHash: event.previousEventHash || '0'.repeat(64),
        claimedTime: event.timestamp || now,
        bootId: event.bootId || 'desktop-boot',
        signature: event.signature || 'SIMULATED_DEVICE_SIGNATURE',
        sessionId: event.sessionId,
        studentId: event.personId || event.studentId,
        matchScore: event.qualityScore || 100,
        capturedLatitude: event.coordinates?.latitude,
        capturedLongitude: event.coordinates?.longitude,
        accuracy: event.coordinates?.accuracy,
        source: event.coordinates?.source || 'gps',
        ...event,
      };
    }
    return this.request('/attendance/capture', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  // ─── GATE ATTENDANCE ────────────────────────────────────────────────────

  async getClockEvents(departmentId?: string, date?: string): Promise<ClockEvent[]> {
    const params = new URLSearchParams();
    if (departmentId) params.append('departmentId', departmentId);
    if (date) params.append('date', date);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/gate/events${qs}`);
  }

  async getDailyClockRecords(departmentId?: string, date?: string): Promise<DailyClockRecord[]> {
    const params = new URLSearchParams();
    if (departmentId) params.append('departmentId', departmentId);
    if (date) params.append('date', date);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/gate/records${qs}`);
  }

  async getGateRecords(filters?: {
    startDate?: string;
    endDate?: string;
    departmentId?: string;
    punctuality?: string;
  }): Promise<DailyClockRecord[]> {
    const params = new URLSearchParams();
    if (filters?.startDate) params.append('startDate', filters.startDate);
    if (filters?.endDate) params.append('endDate', filters.endDate);
    if (filters?.departmentId) params.append('departmentId', filters.departmentId);
    if (filters?.punctuality) params.append('punctuality', filters.punctuality);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/gate/records${qs}`);
  }

  async recordClockEvent(event: Partial<ClockEvent>): Promise<ClockEvent> {
    return this.request('/gate/clock', {
      method: 'POST',
      body: JSON.stringify(event),
    });
  }

  // ─── DEVICES ────────────────────────────────────────────────────────────

  async getDevices(): Promise<Device[]> {
    try {
      const res: any = await this.request('/devices');
      return Array.isArray(res) ? res : (res?.devices || res?.items || []);
    } catch {
      const res: any = await this.request('/admin/devices');
      return Array.isArray(res) ? res : (res?.devices || res?.items || []);
    }
  }

  async getDevice(id: string): Promise<Device> {
    try {
      return await this.request(`/admin/devices/${id}`);
    } catch {
      return await this.request(`/devices/${id}`);
    }
  }

  async registerDevice(device: Partial<Device>): Promise<Device> {
    return this.request('/devices/enroll', {
      method: 'POST',
      body: JSON.stringify(device),
    });
  }

  async updateDeviceLifecycle(id: string, state: string, notes?: string): Promise<Device> {
    return this.request(`/devices/${id}/lifecycle`, {
      method: 'PATCH',
      body: JSON.stringify({ state, notes }),
    });
  }

  // ─── POLICIES ───────────────────────────────────────────────────────────

  async getPolicies(): Promise<Policy[]> {
    const raw = await this.request<any[]>('/policies');
    return (raw || []).map((p: any) => ({
      ...p,
      id: p.id,
      type: (p.type || '').toLowerCase(),
      title: p.title || p.type,
      description: p.description || '',
      scope: (p.scopeLevel || p.scope || 'institution').toLowerCase(),
      scopeId: p.scopeId,
      value: p.value !== undefined ? p.value : (
        p.config?.minimumPercentage ?? (
          p.config?.geofenceRadiusMeters ? {
            latitude: p.config.latitude,
            longitude: p.config.longitude,
            radiusMeters: p.config.geofenceRadiusMeters,
            accuracy: p.config.accuracy,
            capturedAt: p.config.capturedAt,
            capturedBy: p.config.capturedBy,
          } : (
            p.config?.expectedStartHour !== undefined ? {
              expectedStart: p.config.expectedStart || String(p.config.expectedStartHour).padStart(2, '0') + ':00',
              expectedEnd: p.config.expectedEnd || String(p.config.expectedEndHour).padStart(2, '0') + ':00',
              graceMinutes: p.config.gracePeriodMinutes ?? 60,
              clockOutGraceMinutes: p.config.clockOutGraceMinutes ?? 60,
            } : p.config
          )
        )
      ),
      effectiveFrom: p.effectiveFrom,
      version: typeof p.version === 'number' ? `v${p.version}.0` : (p.version || 'v1.0'),
      createdBy: p.createdBy || 'Super Administrator',
      isActive: p.isActive ?? true,
    }));
  }

  async createPolicy(policy: Partial<Policy>): Promise<Policy> {
    return this.request('/policies', {
      method: 'POST',
      body: JSON.stringify(policy),
    });
  }

  async updatePolicy(id: string, updates: Partial<Policy>): Promise<Policy> {
    return this.request(`/policies/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  }

  async saveInstitutionalPolicies(policies: Partial<Policy>[]): Promise<Policy[]> {
    return this.request('/policies/batch', {
      method: 'PUT',
      body: JSON.stringify({ policies }),
    });
  }

  // ─── AUDIT ──────────────────────────────────────────────────────────────

  async getAuditEntries(limit?: number): Promise<AuditEntry[]> {
    const qs = limit ? `?limit=${limit}` : '';
    try {
      const res = await this.request<any>(`/audit-logs${qs}`);
      return Array.isArray(res) ? res : (res?.entries || res?.items || []);
    } catch {
      const res = await this.request<any>(`/audit${qs}`);
      return Array.isArray(res) ? res : (res?.entries || res?.items || []);
    }
  }

  // ─── BIOMETRIC ENROLLMENT ───────────────────────────────────────────────

  async getFingerEnrollments(personId: string): Promise<FingerEnrollment[]> {
    try {
      const res = await this.request<any>(`/identity/persons/${personId}/biometrics`);
      if (Array.isArray(res)) {
        return res;
      }
      if (res && Array.isArray(res.fingers)) {
        return res.fingers.map((f: any) => ({
          position: f.position,
          enrolled: Boolean(f.isEnrolled || f.enrolled),
          enrolledAt: f.enrolledAt,
          quality: f.nfiqQuality ?? f.quality ?? 90,
        }));
      }
    } catch {
      // Fallback: return default 10 fingers structure
    }
    return [
      'right_thumb',
      'right_index',
      'right_middle',
      'right_ring',
      'right_little',
      'left_thumb',
      'left_index',
      'left_middle',
      'left_ring',
      'left_little',
    ].map((pos) => ({
      position: pos as any,
      enrolled: false,
    }));
  }

  async saveFingerEnrollment(personId: string, enrollment: Partial<FingerEnrollment>): Promise<FingerEnrollment> {
    return this.request(`/identity/persons/${personId}/biometrics`, {
      method: 'POST',
      body: JSON.stringify(enrollment),
    });
  }

  async deletePersonBiometrics(personId: string): Promise<{ success: boolean; message: string; purgedCount: number; biometricStatus: string }> {
    return this.request(`/identity/persons/${personId}/biometrics`, {
      method: 'DELETE',
    });
  }

  // ─── SYNC ───────────────────────────────────────────────────────────────

  async getSyncState(): Promise<SyncState> {
    return this.request('/sync/health');
  }

  async syncEvents(batch: SyncBatchRequest): Promise<SyncBatchResponse> {
    return this.request('/sync/events', {
      method: 'POST',
      body: JSON.stringify(batch),
    });
  }

  // ─── ACCOUNT MANAGEMENT ──────────────────────────────────────────

  async getAdminUsers(query?: { page?: number; limit?: number; role?: string; status?: string; search?: string }): Promise<AdminUsersResponse> {
    const params = new URLSearchParams();
    if (query?.page) params.append('page', String(query.page));
    if (query?.limit) params.append('limit', String(query.limit));
    if (query?.role) params.append('role', query.role);
    if (query?.status) params.append('status', query.status);
    if (query?.search) params.append('search', query.search);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.request<any>(`/admin-users${qs}`);
    const rawItems: any[] = Array.isArray(res) ? res : (res?.items || []);
    const items: AdminUserItem[] = rawItems.map((u) => ({
      id: u.id,
      email: u.email || u.person?.email || '',
      username: u.username,
      displayUsername: u.displayUsername,
      identifier: u.identifier,
      fullName: u.fullName || (u.person ? `${u.person.firstName || ''} ${u.person.lastName || ''}`.trim() : '') || u.username || 'User',
      role: u.role,
      storedRole: u.storedRole,
      isHod: u.isHod,
      status: u.status || (u.isActive ? 'ACTIVE' : 'DEACTIVATED'),
      isActive: u.isActive,
      departmentId: u.departmentId ?? null,
      departmentName: u.departmentName ?? null,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
      person: u.person,
    }));
    return {
      items,
      total: typeof res?.total === 'number' ? res.total : items.length,
      page: res?.page || 1,
      limit: res?.limit || 20,
      totalPages: res?.totalPages || Math.ceil(items.length / 20) || 1,
      superAdminCap: res?.superAdminCap,
    };
  }

  async inviteSuperAdmin(data: { firstName: string; lastName: string; email: string; phone?: string }): Promise<{ id: string; username: string; email: string; activationCode: string; expiresAt: string }> {
    return this.request('/admin/users/invite-super-admin', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async updateAdminUserStatus(accountId: string, status: string): Promise<any> {
    return this.request(`/admin/users/${accountId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  async updateAdminUserRole(accountId: string, role: string): Promise<any> {
    return this.request(`/admin-users/${accountId}/role`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    });
  }

  async deactivateAdminUser(accountId: string): Promise<any> {
    return this.request(`/admin-users/${accountId}`, {
      method: 'DELETE',
    });
  }

  async revokeUserSessions(accountId: string): Promise<any> {
    return this.request(`/admin/users/${accountId}/revoke-sessions`, {
      method: 'POST',
    });
  }

  async unlockAdminUser(accountId: string): Promise<any> {
    return this.request(`/admin/users/${accountId}/unlock`, {
      method: 'POST',
    });
  }

  // ─── AUDIT VIEWER (C2.8) ─────────────────────────────────────────────────

  async getAuditLogs(filters?: { action?: string; actorId?: string; entityType?: string; startDate?: string; endDate?: string; page?: number; limit?: number }): Promise<{ entries: any[]; total: number; page: number; limit: number }> {
    const params = new URLSearchParams();
    if (filters?.action) params.append('action', filters.action);
    if (filters?.actorId) params.append('actorId', filters.actorId);
    if (filters?.entityType) params.append('entityType', filters.entityType);
    if (filters?.startDate) params.append('startDate', filters.startDate);
    if (filters?.endDate) params.append('endDate', filters.endDate);
    if (filters?.page) params.append('page', String(filters.page));
    if (filters?.limit) params.append('limit', String(filters.limit));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await this.request<any>(`/audit-logs${qs}`);
    const rawItems: any[] = Array.isArray(res?.entries)
      ? res.entries
      : Array.isArray(res?.items)
      ? res.items
      : [];
    const entries = rawItems.map((item: any) => ({
      id: item.id,
      action: item.action,
      actorId:
        item.actorId ||
        item.actorPersonId ||
        item.actorAccountId ||
        item.actorDeviceId ||
        'system',
      actorName:
        item.actorName ||
        (item.actorPerson
          ? `${item.actorPerson.firstName || ''} ${item.actorPerson.lastName || ''}`.trim()
          : '') ||
        item.actorAccount?.username ||
        item.actorDevice?.name ||
        undefined,
      actorEmail: item.actorEmail || item.actorAccount?.email || undefined,
      entityType: item.entityType || '',
      entityId: item.entityId,
      previousHash: item.previousHash,
      currentHash: item.currentHash,
      payload: item.payload ?? item.details ?? undefined,
      ipAddress: item.ipAddress,
      timestamp: item.timestamp || item.createdAt,
    }));
    return {
      entries,
      total: typeof res?.total === 'number' ? res.total : entries.length,
      page: res?.page ?? filters?.page ?? 1,
      limit: res?.limit ?? filters?.limit ?? 20,
    };
  }

  async exportAuditLogs(filters?: Record<string, any>): Promise<string> {
    const params = new URLSearchParams(filters);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/audit-logs/export${qs}`);
  }

  async verifyAuditChain(): Promise<{ verified: boolean; chainLength?: number; rootHash?: string; currentHash?: string; message?: string }> {
    return this.request('/audit-logs/verify');
  }

  async getLatestAuditCheckpoint(): Promise<any> {
    return this.request('/audit-logs/checkpoint/latest');
  }

  // ─── DEVICE CONSOLE  ───────────────────────────────────────────────

  async getAdminDevices(): Promise<any[]> {
    const res = await this.request<any[]>('/admin/devices');
    return (res || []).map((d: any) => ({
      ...d,
      humanDeviceId: d.humanDeviceId || d.deviceId,
      lastHeartbeat: d.lastHeartbeatAt ?? d.lastHeartbeat ?? null,
      lastHeartbeatAt: d.lastHeartbeatAt ?? d.lastHeartbeat ?? null,
      hasExitCode: Boolean(d.hasExitCode),
      exitCodeVersion: Number(d.exitCodeVersion ?? 0),
    }));
  }

  async createDeviceEnrollmentCode(payload: CreateDeviceEnrollmentCodePayload): Promise<DeviceEnrollmentCodeResult> {
    const body: CreateDeviceEnrollmentCodePayload = {
      deviceRole: payload.deviceRole,
      locationLabel: payload.locationLabel,
    };
    if (payload.scannerSerial) body.scannerSerial = payload.scannerSerial;
    if (payload.departmentId) body.departmentId = payload.departmentId;

    const res = await this.request<BackendDeviceEnrollmentCodeResponse>('/admin/devices/enrollment-codes', {
      method: 'POST',
      body: JSON.stringify(body),
    });

    return {
      enrollmentCode: res.rawCode,
      expiresAt: res.expiresAt,
      rawCode: res.rawCode,
      deviceRole: res.deviceRole,
      locationLabel: res.locationLabel,
    };
  }

  async approveDevice(deviceId: string, body?: { exitPin?: string }): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/approve`, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async suspendDevice(deviceId: string, reason?: string): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  async revokeDevice(deviceId: string, reason?: string): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/revoke`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  async setDeviceExitCode(
    deviceId: string,
    body: { mode?: 'manual' | 'generate'; exitCode?: string },
  ): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/exit-code`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async rotateDeviceExitCode(
    deviceId: string,
    body: { mode?: 'manual' | 'generate'; exitCode?: string },
  ): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/exit-code`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  async clearDeviceExitCode(deviceId: string): Promise<any> {
    return this.request(`/admin/devices/${deviceId}/exit-code`, {
      method: 'DELETE',
    });
  }

  // ─── FLAGGED-EVENT REVIEW QUEUE ─────────────────────────────

  async getFlaggedEvents(filters?: { eventType?: string; issueType?: string; status?: string; departmentId?: string; page?: number; limit?: number }): Promise<{ entries: any[]; total: number }> {
    const params = new URLSearchParams();
    if (filters?.eventType) params.append('eventType', filters.eventType);
    if (filters?.issueType) params.append('issueType', filters.issueType);
    if (filters?.status) params.append('status', filters.status);
    if (filters?.departmentId) params.append('departmentId', filters.departmentId);
    if (filters?.page) params.append('page', String(filters.page));
    if (filters?.limit) params.append('limit', String(filters.limit));
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/review-queue/flagged-events${qs}`);
  }

  async getFlaggedEventDetails(id: string): Promise<any> {
    return this.request(`/review-queue/events/${id}`);
  }

  async acknowledgeFlaggedEvent(id: string, notes: string): Promise<any> {
    return this.request(`/review-queue/events/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ notes }),
    });
  }

  // ─── SYNC HEALTH & FLEET ALERTS  ───────────────────────────────────

  async getSyncHealthOverview(): Promise<any> {
    const res = await this.request<any>('/sync-health/overview');
    if (!res) {
      return {
        totalDevices: 0,
        onlineDevices: 0,
        totalPendingEvents: 0,
        averageLatencyMs: null,
        anomalousDevicesCount: 0,
        devices: [],
      };
    }

    const summary = res.summary || {};
    const rawDevices: any[] = res.devices || [];

    const devices = rawDevices.map((d: any) => ({
      deviceId: d.deviceId || d.id,
      humanDeviceId: d.name || d.humanDeviceId || d.deviceId || d.id,
      role: d.deviceRole === 'GATE_TERMINAL' ? 'GATE_TERMINAL' : d.deviceRole === 'MOBILE_CAPTURE' ? 'MOBILE_CAPTURE' : 'WORKSTATION',
      assignedLocation: d.assignedLocation || undefined,
      pendingOutboxCount: d.pendingCount ?? d.pendingOutboxCount ?? 0,
      lastSyncAt: d.lastSyncAt ? new Date(d.lastSyncAt).toISOString() : undefined,
      lastHeartbeatAt: d.lastHeartbeatAt ? new Date(d.lastHeartbeatAt).toISOString() : undefined,
      neverReported: Boolean(d.neverReported),
      monotonicOffsetMs: d.localClockOffsetMs ?? d.monotonicOffsetMs ?? null,
      status: d.healthStatus ?? d.status ?? 'OFFLINE',
    }));

    return {
      totalDevices: summary.totalDevices ?? res.total ?? 0,
      onlineDevices:
        summary.onlineDevicesCount ??
        res.onlineDevices ??
        0,
      totalPendingEvents: summary.totalPendingEvents ?? res.totalPendingEvents ?? 0,
      averageLatencyMs: res.averageLatencyMs ?? summary.averageLatencyMs ?? null,
      anomalousDevicesCount: summary.anomalousDevicesCount ?? res.anomalousDevicesCount ?? 0,
      devices,
    };
  }

  async getDeviceSyncHealth(deviceId: string): Promise<any> {
    return this.request(`/sync-health/devices/${deviceId}`);
  }

  async getAlerts(): Promise<any[]> {
    const res = await this.request<any>('/alerts');
    const items = Array.isArray(res) ? res : (Array.isArray(res?.alerts) ? res.alerts : []);
    return items.map((a: any) => ({
      ...a,
      humanDeviceId: a.humanDeviceId || a.deviceName || a.deviceIdentifier || a.deviceId,
    }));
  }

  async getAlertsSummary(): Promise<any> {
    return this.request('/alerts/summary');
  }

  // ─── CLEARANCE PASSES & HOD SIGNATURES ──────────────────────

  async uploadHodSignature(payload: { imageBase64: string; mimeType: string }) {
    return this.request<{
      id: string;
      hodPersonId: string;
      mimeType: string;
      fileSize: number;
      imageWidth: number;
      imageHeight: number;
      active: boolean;
      uploadedAt: string;
    }>('/clearance-passes/signature', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async getHodSignatureStatus() {
    return this.request<{ hasSignature: boolean; imageDataUrl?: string | null; mimeType?: string | null }>(
      '/clearance-passes/signature/status',
    );
  }

  async generateClearanceDrafts(payload: { courseOfferingId: string; departmentId?: string }) {
    const res = await this.request<any>('/clearance-passes/drafts', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const drafts = res?.passes || res?.draftPasses || res?.drafts || [];
    const generatedCount = Number(
      res?.generatedCount ?? res?.draftsCreated ?? res?.approvedCount ?? drafts.length ?? 0,
    );
    return {
      ...res,
      generatedCount: Number.isFinite(generatedCount) ? generatedCount : 0,
      approvedCount: Number(res?.approvedCount ?? (Number.isFinite(generatedCount) ? generatedCount : 0)),
      existingApprovedCount: Number(res?.existingApprovedCount ?? 0),
      drafts,
    };
  }

  async getStudentAttendance(query?: {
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
  }> {
    const params = new URLSearchParams();
    if (query?.search) params.append('search', query.search);
    if (query?.studentId) params.append('studentId', query.studentId);
    if (query?.matricNumber) params.append('matricNumber', query.matricNumber);
    if (query?.academicSession && query.academicSession !== 'all') {
      params.append('academicSession', query.academicSession);
    }
    if (query?.courseOfferingId && query.courseOfferingId !== 'all') {
      params.append('courseOfferingId', query.courseOfferingId);
    }
    if (query?.departmentId && query.departmentId !== 'all') {
      params.append('departmentId', query.departmentId);
    }
    if (query?.semester && query.semester !== 'all') {
      params.append('semester', query.semester);
    }
    if (query?.level !== undefined) {
      params.append('level', String(query.level));
    }
    if (query?.page) params.append('page', String(query.page));
    if (query?.limit) params.append('limit', String(query.limit));
    const qs = params.toString();
    return this.request(`/reports/student-attendance${qs ? `?${qs}` : ''}`);
  }

  async getClearancePasses(query?: {
    courseOfferingId?: string;
    departmentId?: string;
    studentId?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedClearancePasses> {
    const params = new URLSearchParams();
    if (query?.courseOfferingId) params.append('courseOfferingId', query.courseOfferingId);
    if (query?.departmentId) params.append('departmentId', query.departmentId);
    if (query?.studentId) params.append('studentId', query.studentId);
    if (query?.status) params.append('status', query.status);
    if (query?.search) params.append('search', query.search);
    if (query?.page) params.append('page', String(query.page));
    if (query?.limit) params.append('limit', String(query.limit));
    const qs = params.toString();
    const res = await this.request<BackendClearancePassesResponse>(`/clearance-passes${qs ? `?${qs}` : ''}`);
    if (!res || !Array.isArray(res.items)) {
      throw new Error('Invalid response received from clearance passes service: items array expected');
    }
    const items: ClearancePass[] = res.items.map((p) => ({
      id: p.id,
      serialNumber: p.serialNumber || p.serial || '',
      studentId: p.studentId,
      studentName: p.studentName || (p.student?.person ? `${p.student.person.firstName || ''} ${p.student.person.lastName || ''}`.trim() : '') || 'Student',
      matricNumber: p.matricNumber || p.student?.matricNumber || '',
      courseOfferingId: p.courseOfferingId,
      courseCode: p.courseCode || p.courseOffering?.course?.code || '',
      courseTitle: p.courseTitle || p.courseOffering?.course?.title || '',
      departmentId: p.departmentId || p.student?.departmentId || '',
      departmentName: p.departmentName || p.student?.department?.name || p.courseOffering?.course?.department?.name,
      attendanceRate: p.attendanceRate ?? p.percentage ?? 0,
      threshold: p.threshold ?? 75,
      status: p.status,
      approvedAt: p.approvedAt || undefined,
      approvedBy: typeof p.approvedBy === 'string'
        ? p.approvedBy
        : (p.approvedBy?.person ? `${p.approvedBy.person.firstName || ''} ${p.approvedBy.person.lastName || ''}`.trim() : undefined),
      revokedAt: p.revokedAt || undefined,
      revokedBy: p.revokedById || undefined,
      revocationReason: p.revocationReason || undefined,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    }));
    return {
      items,
      total: typeof res.total === 'number' ? res.total : items.length,
      page: res.page ?? query?.page ?? 1,
      limit: res.limit ?? query?.limit ?? items.length,
      totalPages: res.totalPages ?? 1,
    };
  }

  async approveClearanceBatch(payload: { passIds: string[] }) {
    return this.request<{ approvedCount: number }>('/clearance-passes/approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async printClearanceBatch(payload: { passIds: string[] }): Promise<Blob> {
    const url = `${this.baseUrl}/clearance-passes/print-batch`;
    const token = await this.getAccessToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const body = await res.json();
        msg = body.message || msg;
      } catch { }
      throw new ApiError(res.status, 'PRINT_BATCH_FAILED', msg);
    }
    return res.blob();
  }

  async printClearancePass(passId: string): Promise<Blob> {
    const url = `${this.baseUrl}/clearance-passes/${encodeURIComponent(passId)}/pdf`;
    const token = await this.getAccessToken();
    const headers: Record<string, string> = {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    const res = await fetch(url, {
      method: 'GET',
      headers,
    });
    if (!res.ok) {
      let msg = res.statusText;
      try {
        const body = await res.json();
        msg = body.message || msg;
      } catch { }
      throw new ApiError(res.status, 'PRINT_PASS_FAILED', msg);
    }
    return res.blob();
  }
}
