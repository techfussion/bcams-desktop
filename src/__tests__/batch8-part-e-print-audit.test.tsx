/**
 * @vitest-environment jsdom
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuditViewerPage } from '@/pages/admin/audit';
import { ReportsPage } from '@/pages/reports';
import { ClearancePassesDialog } from '@/pages/reports/clearance-passes-dialog';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { api } from '@/api';
import { printCurrentView } from '@/lib/print';

const { mockHookToast } = vi.hoisted(() => {
  const fn: any = vi.fn();
  fn.success = vi.fn();
  fn.error = vi.fn();
  fn.info = vi.fn();
  fn.warning = vi.fn();
  return {
    mockHookToast: fn,
  };
});

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

vi.mock('@/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/hooks')>();
  return {
    ...actual,
    useToast: () => ({
      toast: mockHookToast,
    }),
  };
});

vi.mock('@/hooks/use-toast', () => ({
  useToast: () => ({
    toast: mockHookToast,
  }),
}));

beforeEach(() => {
  vi.restoreAllMocks();
  mockHookToast.mockReset();
  mockHookToast.success.mockReset();
  mockHookToast.error.mockReset();
  mockHookToast.warning.mockReset();

  Element.prototype.scrollIntoView = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);

  useAuthStore.setState({
    user: {
      id: 'usr-sa-1',
      personId: 'per-sa-1',
      email: 'admin@bcams.edu',
      fullName: 'Super Admin',
      firstName: 'Super',
      lastName: 'Admin',
      role: 'super_admin',
      roles: ['super_admin'],
      isSuperAdmin: true,
      departmentIds: ['dept-cs'],
      departmentId: 'dept-cs',
    } as any,
    isAuthenticated: true,
    isLoading: false,
  });

  useAcademicSessionStore.setState({
    sessions: [{ id: 'ses-1', name: '2026/2027', isActive: true, currentSemester: 1 } as any],
    currentSession: { id: 'ses-1', name: '2026/2027', isActive: true, currentSemester: 1 } as any,
    fetchSessions: vi.fn().mockResolvedValue(undefined),
  } as any);
});

afterEach(() => {
  delete (window as any).bcamsDesktop;
  cleanup();
});

describe('Batch 8 Part E: Desktop Print Integration, Audit Modal & Pagination', () => {
  it('E1a: ReportsPage invokes Electron native print dialog and only toasts success on confirmation (quiet on cancel)', async () => {
    const printDocMock = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, cancelled: true })
      .mockResolvedValueOnce({ success: false, cancelled: false, reason: 'Printer offline' });
    (window as any).bcamsDesktop = {
      print: { document: printDocMock },
    };

    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400, levels: [100, 200, 300, 400] },
    ] as any);
    vi.spyOn(api, 'getCourses').mockResolvedValue([
      { id: 'crs-1', code: 'CSC201', title: 'Data Structures', departmentId: 'dept-cs', levels: [200] },
    ] as any);
    vi.spyOn(api, 'getCourseOfferings').mockResolvedValue([
      { id: 'off-1', courseId: 'crs-1', courseCode: 'CSC201', academicSession: '2026/2027', level: 200, departmentId: 'dept-cs' },
    ] as any);
    vi.spyOn(api, 'getAcademicSessions').mockResolvedValue([
      { id: 'ses-1', name: '2026/2027', isActive: true },
    ] as any);
    vi.spyOn(api, 'getStudentAttendance').mockResolvedValue({
      total: 1,
      page: 1,
      limit: 100,
      totalPages: 1,
      policyThreshold: 75,
      items: [
        {
          studentId: 'stu-1',
          matricNumber: 'CSC/2025/001',
          studentName: 'Amina Bello',
          programme: 'B.Sc. Computer Science',
          departmentId: 'dept-cs',
          level: 200,
          courses: [
            {
              courseOfferingId: 'off-1',
              courseCode: 'CSC201',
              courseTitle: 'Data Structures',
              academicSession: '2026/2027',
              semester: 'FIRST',
              attendedSessions: 9,
              totalSessions: 10,
              totalEligibleSessions: 10,
              attendancePercentage: 90,
              policyThreshold: 75,
              meetsThreshold: true,
              qualificationStatus: 'QUALIFIED',
            },
          ],
        },
      ],
    } as any);

    render(
      <MemoryRouter>
        <ReportsPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Amina Bello')).toBeTruthy();

    // 1. Confirmed print -> success toast
    fireEvent.click(screen.getByRole('button', { name: /print roster/i }));
    const confirmPrint = await screen.findByRole('button', { name: /print filtered roster/i });
    fireEvent.click(confirmPrint);

    await waitFor(() => {
      expect(printDocMock).toHaveBeenCalledTimes(1);
      expect(mockHookToast.success).toHaveBeenCalledWith('Roster sent to print queue');
    });
    expect(printDocMock.mock.calls[0][0].html).toContain('Amina Bello');

    // 2. Cancelled print -> quiet, zero success/error toast
    mockHookToast.success.mockClear();
    mockHookToast.error.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /print roster/i }));
    const confirmCancel = await screen.findByRole('button', { name: /print filtered roster/i });
    fireEvent.click(confirmCancel);

    await waitFor(() => expect(printDocMock).toHaveBeenCalledTimes(2));
    expect(mockHookToast.success).not.toHaveBeenCalled();
    expect(mockHookToast.error).not.toHaveBeenCalled();

    // 3. Printer error -> error toast, no false success
    fireEvent.click(screen.getByRole('button', { name: /print roster/i }));
    const confirmErr = await screen.findByRole('button', { name: /print filtered roster/i });
    fireEvent.click(confirmErr);

    await waitFor(() => expect(mockHookToast.error).toHaveBeenCalledWith('Printer offline'));
    expect(mockHookToast.success).not.toHaveBeenCalled();
  });

  it('E1b: ClearancePassesDialog sends PDF to native Electron print dialog and respects cancellation', async () => {
    const printDocMock = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false, cancelled: true });
    (window as any).bcamsDesktop = {
      print: { document: printDocMock },
    };

    const offering: any = {
      id: 'off-1',
      courseCode: 'CSC201',
      courseTitle: 'Data Structures',
      academicSession: '2026/2027',
      level: 200,
    };

    vi.spyOn(api, 'getHodSignatureStatus').mockResolvedValue({ hasSignature: true } as any);
    vi.spyOn(api, 'getClearancePasses').mockResolvedValue({
      total: 2,
      page: 1,
      limit: 50,
      items: [
        {
          id: 'cl-1',
          studentId: 'stu-1',
          studentName: 'Chidi Okonkwo',
          matricNumber: 'CSC/2025/009',
          passCode: 'CLR-2026-0001',
          courseOfferingId: 'off-1',
          courseCode: 'CSC201',
          status: 'APPROVED',
          attendanceRate: 88,
          threshold: 75,
          sessionsAttended: 8,
          totalSessions: 9,
        },
        {
          id: 'cl-2',
          studentId: 'stu-2',
          studentName: 'Zainab Musa',
          matricNumber: 'CSC/2025/010',
          passCode: 'CLR-2026-0002',
          courseOfferingId: 'off-1',
          courseCode: 'CSC201',
          status: 'APPROVED',
          attendanceRate: 92,
          threshold: 75,
          sessionsAttended: 9,
          totalSessions: 9,
        },
      ],
    } as any);
    vi.spyOn(api, 'printClearancePass').mockResolvedValue(
      new Blob(['%PDF-1.4 fake pdf'], { type: 'application/pdf' }),
    );
    vi.spyOn(api, 'printClearanceBatch').mockResolvedValue(
      new Blob(['%PDF-1.4 batch pdf'], { type: 'application/pdf' }),
    );

    render(
      <ClearancePassesDialog
        isOpen={true}
        onClose={vi.fn()}
        offering={offering}
        departmentId="dept-cs"
        isSuperAdmin={false}
      />
    );

    expect(await screen.findByText('Chidi Okonkwo')).toBeTruthy();

    // Single print -> sends pdfBase64 via bcamsDesktop.print.document
    const singlePrintBtns = screen.getAllByRole('button', { name: /^Print$/i });
    fireEvent.click(singlePrintBtns[0]);
    await waitFor(() => expect(printDocMock).toHaveBeenCalledTimes(1));
    expect(printDocMock.mock.calls[0][0].pdfBase64).toBeTruthy();
    expect(mockHookToast.success).toHaveBeenCalled();

    // Batch print cancelled -> quiet, no toast
    mockHookToast.success.mockClear();
    mockHookToast.error.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Select Approved/i }));
    fireEvent.click(screen.getByRole('button', { name: /Batch Print Passes/i }));
    await waitFor(() => expect(printDocMock).toHaveBeenCalledTimes(2));
    expect(mockHookToast.success).not.toHaveBeenCalled();
    expect(mockHookToast.error).not.toHaveBeenCalled();
  });

  it('E1c: AccessCodesPage & IssueCodeDialog route print through printCurrentView -> Electron print IPC', async () => {
    const printDocMock = vi.fn().mockResolvedValue({ success: true });
    (window as any).bcamsDesktop = {
      print: { document: printDocMock },
    };

    const res = await printCurrentView('Direct Check');
    expect(res.success).toBe(true);
    expect(res.method).toBe('electron');
    expect(printDocMock).toHaveBeenCalledWith({ title: 'Direct Check' });

    // 1. IssueCodeDialog Print Slip -> invokes bcamsDesktop.print.document
    vi.spyOn(api, 'getStudents').mockResolvedValue([
      {
        id: 'stu-alice',
        personId: 'person-alice-01',
        matricNumber: 'CSC/2023/042',
        fullName: 'Alice Emeka',
        firstName: 'Alice',
        lastName: 'Emeka',
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        level: 200,
      } as any,
    ]);
    vi.spyOn(api, 'issueCode').mockResolvedValue({
      accountId: 'acc-alice-01',
      code: 'ABCD-EFGH-JK23',
      expiresAt: '2026-12-01T10:00:00Z',
      isReset: false,
      role: 'STUDENT',
      username: 'stu_alice',
      status: 'INVITED',
    } as any);

    const { unmount } = render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={useAuthStore.getState().user}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: 'CSC/2023/042' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    const printSlipBtn = await screen.findByRole('button', { name: /print slip/i });
    fireEvent.click(printSlipBtn);
    await waitFor(() => expect(printDocMock).toHaveBeenCalledTimes(2));
    unmount();

    // 2. AccessCodesPage Bulk Print Sheet -> invokes bcamsDesktop.print.document
    vi.spyOn(api, 'searchCandidates').mockResolvedValue({ count: 0, results: [] } as any);
    vi.spyOn(api, 'getDepartments').mockResolvedValue([
      { id: 'dept-cs', code: 'CSC', name: 'Computer Science', finalLevel: 400, levels: [100, 200, 300, 400] },
    ] as any);
    vi.spyOn(api, 'bulkIssueCodes').mockResolvedValue({
      count: 1,
      results: [
        {
          accountId: 'acc-1',
          username: 'stu_alice',
          identifier: 'CSC/2023/042',
          code: '9W8X-7K6P-5V4M',
          expiresAt: '2026-12-01T10:00:00Z',
          status: 'INVITED',
        },
      ],
    } as any);

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route path="/access-codes" element={<AccessCodesPage />} />
        </Routes>
      </MemoryRouter>
    );

    const bulkTab = screen.getByRole('tab', { name: /bulk issuance/i });
    fireEvent.pointerDown(bulkTab, { button: 0 });
    fireEvent.click(bulkTab);
    fireEvent.keyDown(bulkTab, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('button', { name: /generate bulk access codes/i }));
    const printSheetBtn = await screen.findByRole('button', { name: /print sheet/i });
    fireEvent.click(printSheetBtn);
    await waitFor(() => expect(printDocMock).toHaveBeenCalledTimes(3));
  });

  it('E2 & E3: Audit detail modal scrolls & wraps long metadata cleanly and Pagination controls sync page and pageSize with server', async () => {
    const longValue = 'X'.repeat(240);
    const getAuditLogsSpy = vi.spyOn(api, 'getAuditLogs').mockImplementation(async (params: any) => {
      const pg = params?.page ?? 1;
      const lim = params?.limit ?? 25;
      return {
        total: 60,
        page: pg,
        limit: lim,
        entries: [
          {
            id: `aud-${pg}-1`,
            action: 'POLICY_UPDATE',
            actorId: 'usr-sa-1',
            actorName: 'Admin User',
            actorEmail: 'admin@bcams.edu',
            entityType: 'Policy',
            entityId: `ent-${longValue}`,
            currentHash: 'a'.repeat(64),
            previousHash: 'b'.repeat(64),
            payload: { blob: longValue, note: `Page ${pg} / Limit ${lim}` },
            timestamp: '2026-11-26T09:00:00Z',
          },
        ],
      } as any;
    });
    vi.spyOn(api, 'getLatestAuditCheckpoint').mockResolvedValue(null as any);
    vi.spyOn(api, 'verifyAuditChain').mockResolvedValue({ verified: true, chainLength: 60 } as any);

    render(
      <MemoryRouter>
        <AuditViewerPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Admin User')).toBeTruthy();
    expect(getAuditLogsSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 25 }));
    expect(screen.getByText(/Showing/i)).toBeTruthy();

    // E2: Open event detail dialog and verify scrollable + wrapped classes
    fireEvent.click(screen.getByTitle('Inspect raw event payload'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('overflow-y-auto');
    expect(dialog.className).toContain('max-h-[85vh]');
    const pre = dialog.querySelector('pre');
    expect(pre?.className).toContain('whitespace-pre-wrap');
    expect(pre?.className).toContain('break-words');
    const closeBtns = screen.getAllByRole('button', { name: /^Close$/i });
    fireEvent.click(closeBtns[closeBtns.length - 1]);

    // E3: Click page 2 in shared <Pagination>
    const page2Btn = screen.getByRole('button', { name: '2' });
    fireEvent.click(page2Btn);
    await waitFor(() => {
      expect(getAuditLogsSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 2, limit: 25 }));
    });

    // Change page size from 25 to 50 -> resets to page 1 and fetches limit: 50
    const pageSizeSelect = screen.getByDisplayValue('25');
    fireEvent.change(pageSizeSelect, { target: { value: '50' } });
    await waitFor(() => {
      expect(getAuditLogsSpy).toHaveBeenCalledWith(expect.objectContaining({ page: 1, limit: 50 }));
    });
  });
});
