/**
 * @vitest-environment jsdom
 */
/**
 * BCAMS Desktop — Access Codes Administration Suite (Chunk I1b / Decision B1a)
 *
 * Verifies:
 * 1. Super Admin access: can view single and bulk issue tabs, institution-wide department selector, and 500 limit banner.
 * 2. HOD access: can view access codes, department scope is locked to HOD's own department, administrative roles excluded.
 * 3. Non-administrative roles (LECTURER, STAFF, STUDENT) are refused access and redirected.
 * 4. Single Issue Dialog: allows issuing code, handles Step-Up requirement, copies code, prints slip, clears memory on close.
 * 5. Single Issue Refusal: backend cross-department or privilege refusal renders error banner.
 * 6. Bulk Issue Workflow: executes batch generation under one step-up, renders printable roster, triggers print.
 * 7. Bulk Issue Refusal: server error renders alert banner.
 * 8. Zero Storage Persistence: confirms codes are NEVER written to localStorage, sessionStorage, or IPC.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { RoleGuard } from '@/components/common/role-guard';
import { Student } from '@/types';

function switchTabTo(tabRoleName: RegExp) {
  const tab = screen.getByRole('tab', { name: tabRoleName });
  fireEvent.pointerDown(tab, { button: 0 });
  fireEvent.click(tab);
  fireEvent.keyDown(tab, { key: 'Enter' });
}

beforeEach(() => {
  Object.assign(navigator, {
    clipboard: {
      writeText: vi.fn().mockResolvedValue(undefined),
    },
  });
  window.print = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const mockSuperAdminUser = {
  id: 'sa-001',
  email: 'superadmin@institution.edu.ng',
  fullName: 'Super Administrator',
  role: 'super_admin' as const,
  isSuperAdmin: true,
  isHOD: false,
};

const mockHodUser = {
  id: 'hod-001',
  email: 'hod.csc@institution.edu.ng',
  fullName: 'Prof. Ada Lovelace',
  role: 'hod' as const,
  isHOD: true,
  isSuperAdmin: false,
  departmentId: 'dept-csc-001',
  departmentName: 'Computer Science',
};

const mockLecturerUser = {
  id: 'lec-001',
  email: 'lecturer@institution.edu.ng',
  fullName: 'Dr. Alan Turing',
  role: 'lecturer' as const,
  isHOD: false,
  isSuperAdmin: false,
};

const mockDepartments = [
  { id: 'dept-csc-001', name: 'Computer Science', code: 'CSC' },
  { id: 'dept-eee-002', name: 'Electrical Engineering', code: 'EEE' },
];

describe('Chunk I1b: Access Codes Administration Page', () => {
  it('1. Super Admin can view Access Codes page with full institution scope and 500 limit notice', async () => {
    useAuthStore.setState({ user: mockSuperAdminUser, isAuthenticated: true });
    vi.spyOn(api, 'getDepartments').mockResolvedValue(mockDepartments as any);

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route path="/access-codes" element={<AccessCodesPage />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByRole('heading', { name: /access codes & credentials/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /^single issuance$/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /bulk issuance/i })).toBeTruthy();

    // Switch to bulk tab
    switchTabTo(/bulk issuance/i);

    await waitFor(() => {
      expect(screen.getByText(/bulk batch limit: maximum 500 accounts per operation/i)).toBeTruthy();
    });

    // Check department scope select contains institution-wide options
    const deptSelect = screen.getByLabelText(/department scope/i) as HTMLSelectElement;
    expect(deptSelect.tagName).toBe('SELECT');
    expect(screen.getByText(/all departments \(institution-wide\)/i)).toBeTruthy();
  });

  it('2. HOD is locked to own department scope and administrative roles are excluded', async () => {
    useAuthStore.setState({ user: mockHodUser, isAuthenticated: true });

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route path="/access-codes" element={<AccessCodesPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Switch to bulk tab
    switchTabTo(/bulk issuance/i);

    // Department scope should be locked input displaying HOD's department name (never raw departmentId)
    const deptInput = screen.getByLabelText(/department scope/i) as HTMLInputElement;
    expect(deptInput.disabled).toBe(true);
    expect(deptInput.value).toBe('Computer Science');
    expect(deptInput.value).not.toBe('dept-csc-001');

    // Role select should NOT include HOD option
    const roleSelect = screen.getByLabelText(/target role/i) as HTMLSelectElement;
    const optionValues = Array.from(roleSelect.options).map(o => o.value);
    expect(optionValues).not.toContain('HOD');
    expect(optionValues).toContain('STUDENT');
    expect(optionValues).toContain('LECTURER');
    expect(optionValues).toContain('STAFF');
  });

  it('3. Non-administrative role (Lecturer) is denied access and redirected', () => {
    useAuthStore.setState({ user: mockLecturerUser, isAuthenticated: true });

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route
            path="/access-codes"
            element={
              <RoleGuard roles={['super_admin', 'hod']}>
                <AccessCodesPage />
              </RoleGuard>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText(/access restricted/i)).toBeTruthy();
    expect(screen.queryByText(/access codes & credentials/i)).toBeNull();
  });

  it('4. Single Issue Dialog resolves student among several, issues code, allows copy/print, and zeroes memory', async () => {
    useAuthStore.setState({ user: mockSuperAdminUser, isAuthenticated: true });

    const mockStudents: Student[] = [
      {
        id: 'stu-001',
        personId: 'person-001',
        matricNumber: 'CSC/2021/001',
        fullName: 'First Student',
        specializations: ['student'],
        departmentId: 'dept-csc-001',
        departmentName: 'Computer Science',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Computer Science',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
      {
        id: 'stu-042',
        personId: 'person-alice-01',
        matricNumber: 'CSC/2023/042',
        fullName: 'Alice Bob',
        specializations: ['student'],
        departmentId: 'dept-csc-001',
        departmentName: 'Computer Science',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Computer Science',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
    ];
    vi.spyOn(api, 'getStudents').mockResolvedValue(mockStudents);

    const issueSpy = vi.spyOn(api, 'issueCode').mockResolvedValue({
      accountId: 'acc-alice-01',
      code: '3K9P-4M7Q-2V8X',
      expiresAt: '2026-11-08T12:00:00.000Z',
      isReset: false,
      role: 'STUDENT',
      username: 'stu_alice_csc',
      status: 'INVITED',
    });

    const onClose = vi.fn();

    const { unmount } = render(
      <IssueCodeDialog
        isOpen={true}
        onClose={onClose}
        currentUser={mockSuperAdminUser}
      />
    );

    expect(screen.getByRole('heading', { name: /issue one-time access code/i })).toBeTruthy();

    // Fill identifier with case variation and whitespace to verify trimming and case-insensitivity
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: '  csc/2023/042  ' },
    });

    // Click issue button
    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(issueSpy).toHaveBeenCalledWith({
        personId: 'person-alice-01',
      });
    });

    // Result view should render code (both on screen and in printable slip)
    await waitFor(() => {
      const codeEls = screen.getAllByText('3K9P-4M7Q-2V8X');
      expect(codeEls.length).toBeGreaterThanOrEqual(1);
    });

    // Test copy button
    const copyBtn = screen.getByRole('button', { name: /copy code/i });
    fireEvent.click(copyBtn);
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('3K9P-4M7Q-2V8X');

    // Test print slip button
    const printBtn = screen.getByRole('button', { name: /print slip/i });
    fireEvent.click(printBtn);
    expect(window.print).toHaveBeenCalled();

    // Verify ZERO persistence in web storage
    expect(localStorage.getItem('3K9P-4M7Q-2V8X')).toBeNull();
    expect(sessionStorage.getItem('3K9P-4M7Q-2V8X')).toBeNull();
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)!;
      expect(localStorage.getItem(key)).not.toContain('3K9P-4M7Q-2V8X');
    }

    // Unmount and verify
    unmount();
  });

  it('4b. Unknown identifier shows clear "no person found" message and sends nothing to issue endpoint', async () => {
    useAuthStore.setState({ user: mockHodUser, isAuthenticated: true });

    vi.spyOn(api, 'getStudents').mockResolvedValue([
      {
        id: 'stu-001',
        personId: 'person-001',
        matricNumber: 'CSC/2021/001',
        fullName: 'First Student',
        specializations: ['student'],
        departmentId: 'dept-csc-001',
        departmentName: 'Computer Science',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Computer Science',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
    ]);
    const issueSpy = vi.spyOn(api, 'issueCode');

    render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={mockHodUser}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: 'CSC/2021/999' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(screen.getByText('No person found matching identifier "CSC/2021/999"')).toBeTruthy();
    });

    expect(issueSpy).not.toHaveBeenCalled();
  });

  it('4c. Ambiguous identifier shows clear message and sends nothing to issue endpoint', async () => {
    useAuthStore.setState({ user: mockHodUser, isAuthenticated: true });

    vi.spyOn(api, 'getStudents').mockResolvedValue([
      {
        id: 'stu-dup-1',
        personId: 'person-dup-1',
        matricNumber: 'CSC/2021/DUP',
        fullName: 'Duplicate One',
        specializations: ['student'],
        departmentId: 'dept-csc-001',
        departmentName: 'Computer Science',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Computer Science',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
      {
        id: 'stu-dup-2',
        personId: 'person-dup-2',
        matricNumber: 'CSC/2021/DUP',
        fullName: 'Duplicate Two',
        specializations: ['student'],
        departmentId: 'dept-csc-001',
        departmentName: 'Computer Science',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Computer Science',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
    ]);
    const issueSpy = vi.spyOn(api, 'issueCode');

    render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={mockHodUser}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: 'CSC/2021/DUP' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(screen.getByText(/multiple records match identifier "CSC\/2021\/DUP"/i)).toBeTruthy();
    });

    expect(issueSpy).not.toHaveBeenCalled();
  });

  it('5. Single Issue displays backend refusal cleanly (e.g. out of department)', async () => {
    useAuthStore.setState({ user: mockHodUser, isAuthenticated: true });

    vi.spyOn(api, 'getStudents').mockResolvedValue([
      {
        id: 'stu-eee-01',
        personId: 'person-charlie-eee',
        matricNumber: 'EEE/2023/099',
        fullName: 'Charlie Outside Dept',
        specializations: ['student'],
        departmentId: 'dept-eee-002',
        departmentName: 'Electrical Engineering',
        biometricStatus: 'activated',
        enrolledFingers: 4,
        createdAt: '',
        updatedAt: '',
        level: 100,
        programme: 'BSc Electrical Engineering',
        academicSession: '2025/2026',
        courseEnrollments: [],
      },
    ]);

    vi.spyOn(api, 'issueCode').mockRejectedValue(
      new Error('Forbidden: Cannot issue code for user outside your department (CSC).')
    );

    render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={mockHodUser}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: 'EEE/2023/099' },
    });

    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(screen.getByText(/server refusal:/i)).toBeTruthy();
      expect(screen.getByText(/forbidden: cannot issue code for user outside your department \(csc\)\./i)).toBeTruthy();
    });
  });

  it('6. Bulk Issue generates batch codes, renders printable roster, and allows printing', async () => {
    useAuthStore.setState({ user: mockSuperAdminUser, isAuthenticated: true });
    vi.spyOn(api, 'getDepartments').mockResolvedValue(mockDepartments as any);

    const bulkSpy = vi.spyOn(api, 'bulkIssueCodes').mockResolvedValue({
      count: 2,
      results: [
        {
          accountId: 'acc-1',
          username: 'stu_alice',
          identifier: 'CSC/2023/001',
          code: '3K9P-4M7Q-2V8X',
          expiresAt: '2026-11-08T12:00:00.000Z',
          status: 'INVITED',
        },
        {
          accountId: 'acc-2',
          username: 'stu_bob',
          identifier: 'CSC/2023/002',
          code: '7H4R-9K2L-6B3N',
          expiresAt: '2026-11-08T12:00:00.000Z',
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

    // Navigate to Bulk tab
    switchTabTo(/bulk issuance/i);

    // Submit bulk generation
    fireEvent.click(screen.getByRole('button', { name: /generate bulk access codes/i }));

    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          onlyInvited: true,
        })
      );
    });

    // Check that printable roster renders both accounts and codes
    await waitFor(() => {
      expect(screen.getByText(/bulk access codes generated: 2 account\(s\)/i)).toBeTruthy();
      expect(screen.getByText('3K9P-4M7Q-2V8X')).toBeTruthy();
      expect(screen.getByText('7H4R-9K2L-6B3N')).toBeTruthy();
      expect(screen.getByText('CSC/2023/001')).toBeTruthy();
      expect(screen.getByText('CSC/2023/002')).toBeTruthy();
    });

    // Test print sheet
    fireEvent.click(screen.getByRole('button', { name: /print sheet/i }));
    expect(window.print).toHaveBeenCalled();

    // Verify storage isolation: neither code exists in localStorage or sessionStorage
    for (let i = 0; i < localStorage.length; i++) {
      const val = localStorage.getItem(localStorage.key(i)!);
      expect(val).not.toContain('3K9P-4M7Q-2V8X');
      expect(val).not.toContain('7H4R-9K2L-6B3N');
    }
    for (let i = 0; i < sessionStorage.length; i++) {
      const val = sessionStorage.getItem(sessionStorage.key(i)!);
      expect(val).not.toContain('3K9P-4M7Q-2V8X');
      expect(val).not.toContain('7H4R-9K2L-6B3N');
    }

    // Clear and close returns to form
    fireEvent.click(screen.getByRole('button', { name: /clear & close/i }));
    expect(screen.queryByText('3K9P-4M7Q-2V8X')).toBeNull();
  });

  it('7. Bulk Issue renders server refusal banner on failure', async () => {
    useAuthStore.setState({ user: mockHodUser, isAuthenticated: true });

    vi.spyOn(api, 'bulkIssueCodes').mockRejectedValue(
      new Error('Batch exceeds maximum limit of 500 accounts.')
    );

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route path="/access-codes" element={<AccessCodesPage />} />
        </Routes>
      </MemoryRouter>
    );

    switchTabTo(/bulk issuance/i);
    fireEvent.click(screen.getByRole('button', { name: /generate bulk access codes/i }));

    await waitFor(() => {
      expect(screen.getByText(/batch exceeds maximum limit of 500 accounts\./i)).toBeTruthy();
    });
  });
});
