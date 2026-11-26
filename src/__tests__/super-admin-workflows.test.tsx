/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { PersonFormDialog } from '@/components/people/person-form-dialog';
import { StaffPage } from '@/pages/people/staff';
import { AccountManagementPage } from '@/pages/admin/accounts';

function switchTabTo(tabRoleName: RegExp) {
  const tab = screen.getByRole('tab', { name: tabRoleName });
  fireEvent.pointerDown(tab, { button: 0 });
  fireEvent.click(tab);
  fireEvent.keyDown(tab, { key: 'Enter' });
}

const mockSuperAdminUser = {
  id: 'sa-001',
  email: 'superadmin@institution.edu.ng',
  fullName: 'Super Administrator',
  role: 'super_admin' as const,
  isSuperAdmin: true,
  isHOD: false,
};

const mockDepartments = [
  { id: 'dept-csc', name: 'Computer Science', code: 'CSC', finalLevel: 400, levels: [100, 200, 300, 400] },
  { id: 'dept-eee', name: 'Electrical Engineering', code: 'EEE', finalLevel: 500, levels: [100, 200, 300, 400, 500] },
];

describe('Super Admin Workflows & Access-Code Management', () => {
  beforeEach(() => {
    if (typeof Element !== 'undefined') {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (typeof HTMLElement !== 'undefined') {
      HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
      HTMLElement.prototype.releasePointerCapture = vi.fn();
    }
    useAuthStore.setState({ user: mockSuperAdminUser, isAuthenticated: true });
    vi.spyOn(api, 'getDepartments').mockResolvedValue(mockDepartments as any);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('1. IssueCodeDialog: renders server candidates, shows eligibility badge, and handles selection', async () => {
    const searchSpy = vi.spyOn(api, 'searchCandidates').mockResolvedValue({
      count: 2,
      results: [
        {
          accountId: 'acc-1',
          fullName: 'Ada Lovelace',
          identifier: 'CSC/2023/001',
          departmentName: 'Computer Science',
          role: 'STUDENT',
          status: 'ACTIVE',
          hasActiveCode: true,
          eligible: true,
        },
        {
          accountId: 'acc-2',
          fullName: 'Ineligible Student',
          identifier: 'CSC/2023/099',
          departmentName: 'Computer Science',
          role: 'STUDENT',
          status: 'ACTIVE',
          hasActiveCode: false,
          eligible: false,
          ineligibilityReason: 'Student lacks session_capture capability',
        },
      ],
    });

    const issueSpy = vi.spyOn(api, 'issueCode').mockResolvedValue({
      accountId: 'acc-1',
      code: '3K9P-4M7Q-2V8X',
      expiresAt: '2026-11-20T12:00:00.000Z',
      isReset: true,
      role: 'STUDENT',
      username: 'ada_csc',
      status: 'ACTIVE',
    });

    render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={mockSuperAdminUser}
      />
    );

    // Type query to trigger candidate search
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. csc\/2023\/001/i), {
      target: { value: 'Ada' },
    });

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          q: 'Ada',
        })
      );
    });

    // Check candidate results rendered
    await waitFor(() => {
      expect(screen.getByText(/ada lovelace/i)).toBeTruthy();
      expect(screen.getByText(/ineligible student/i)).toBeTruthy();
      expect(screen.getByText(/student lacks session_capture capability/i)).toBeTruthy();
      expect(screen.getByText(/active code/i)).toBeTruthy();
    });

    // Click eligible candidate
    fireEvent.click(screen.getByText(/ada lovelace/i));

    // Verify candidate selected card is shown with active code warning
    await waitFor(() => {
      expect(screen.getByText(/this account already has an active access code\. issuing will replace it\./i)).toBeTruthy();
    });

    // Submit code issuance
    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(issueSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'acc-1',
        })
      );
    });
  });

  it('2. Bulk Issuance: explicit checkbox selection, replacement warning, and structured 400 rejection', async () => {
    vi.spyOn(api, 'searchCandidates').mockResolvedValue({
      count: 2,
      results: [
        {
          accountId: 'acc-101',
          fullName: 'Prof. Turing',
          username: 'aturing',
          identifier: 'STF-001',
          departmentName: 'Computer Science',
          role: 'LECTURER',
          status: 'ACTIVE',
          hasActiveCode: true,
          eligible: true,
        },
        {
          accountId: 'acc-102',
          fullName: 'Grace Hopper',
          username: 'ghopper',
          identifier: 'STF-002',
          departmentName: 'Computer Science',
          role: 'LECTURER',
          status: 'INVITED',
          hasActiveCode: false,
          eligible: true,
        },
      ],
    });

    const bulkSpy = vi.spyOn(api, 'bulkIssueCodes').mockRejectedValue({
      status: 400,
      data: {
        statusCode: 400,
        error: 'INELIGIBLE_SELECTION',
        message: 'One or more selected accounts are ineligible for access code issuance',
        invalidAccounts: [
          {
            accountId: 'acc-101',
            username: 'aturing',
            reason: 'Account status is suspended',
          },
        ],
      },
    });

    render(
      <MemoryRouter initialEntries={['/access-codes']}>
        <Routes>
          <Route path="/access-codes" element={<AccessCodesPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Switch to bulk tab
    switchTabTo(/bulk issuance/i);

    // Wait for candidate accounts to load in table
    await waitFor(() => {
      expect(screen.getByText(/prof\. turing/i)).toBeTruthy();
      expect(screen.getByText(/grace hopper/i)).toBeTruthy();
    });

    // Check replacement notice is displayed because acc-101 has active code
    expect(screen.getByText(/issuing codes will replace active access codes for/i)).toBeTruthy();

    // Check button reflects selected count
    const generateBtn = screen.getByRole('button', { name: /generate bulk access codes \(2\)/i });
    expect(generateBtn).toBeTruthy();

    // Click submit to trigger bulk issuance
    fireEvent.click(generateBtn);

    await waitFor(() => {
      expect(bulkSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          accountIds: expect.arrayContaining(['acc-101', 'acc-102']),
        })
      );
    });

    // Verify structured rejection banner is rendered
    await waitFor(() => {
      expect(screen.getByText(/ineligible accounts refusal:/i)).toBeTruthy();
      expect(screen.getByText(/account status is suspended/i)).toBeTruthy();
    });
  });

  it('3. Staff Registration: calls api.createStaff before updating state', async () => {
    vi.spyOn(api, 'getStaff').mockResolvedValue([]);
    const createStaffSpy = vi.spyOn(api, 'createStaff').mockResolvedValue({
      id: 'staff-99',
      staffNumber: 'STF-999',
      fullName: 'New Staff Member',
      firstName: 'New',
      lastName: 'Staff Member',
      departmentId: 'dept-csc',
      departmentName: 'Computer Science',
      email: 'newstaff@institution.edu.ng',
      role: 'staff',
    } as any);

    render(
      <MemoryRouter initialEntries={['/staff']}>
        <Routes>
          <Route path="/staff" element={<StaffPage />} />
        </Routes>
      </MemoryRouter>
    );

    // Open Register Staff dialog after page finishes loading
    const addBtn = await screen.findByRole('button', { name: /register staff/i });
    fireEvent.click(addBtn);

    // Fill form
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. adebayo babatunde/i), { target: { value: 'New Staff Member' } });
    fireEvent.change(screen.getByPlaceholderText(/stf-cs-042/i), { target: { value: 'STF-999' } });
    fireEvent.change(screen.getByPlaceholderText(/name@university\.edu\.ng/i), { target: { value: 'newstaff@institution.edu.ng' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. higher executive officer/i), { target: { value: 'Higher Executive Officer' } });

    // Submit form
    fireEvent.click(screen.getByRole('button', { name: /register person/i }));

    await waitFor(() => {
      expect(createStaffSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          fullName: 'New Staff Member',
          staffNumber: 'STF-999',
          departmentId: 'dept-csc',
        })
      );
    });
  });

  it('4. PersonFormDialog: allows Super Admin to create department inline without losing form data', async () => {
    const createDeptSpy = vi.spyOn(api, 'createDepartment').mockResolvedValue({
      id: 'dept-new-001',
      name: 'Cybersecurity',
      code: 'CYB',
    } as any);

    const onDeptCreated = vi.fn();

    render(
      <PersonFormDialog
        open={true}
        onOpenChange={vi.fn()}
        personType="staff"
        departments={mockDepartments as any}
        currentUserRole="SUPER_ADMINISTRATOR"
        onDepartmentCreated={onDeptCreated}
        onSubmitStaff={vi.fn()}
      />
    );

    // Fill staff name
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. adebayo babatunde/i), { target: { value: 'Alice Smith' } });

    // Click inline "+ Create Department"
    const createDeptBtn = screen.getByRole('button', { name: /create department/i });
    fireEvent.click(createDeptBtn);

    // Fill new department dialog including mandatory finalLevel
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. mee/i), { target: { value: 'CYB' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. mechanical engineering/i), { target: { value: 'Cybersecurity' } });
    const levelTrigger = screen.getByTestId('inline-dept-final-level-trigger');
    fireEvent.keyDown(levelTrigger, { key: 'ArrowDown' });
    fireEvent.click(await screen.findByRole('option', { name: /400 Level/i }));

    // Submit new department
    fireEvent.click(screen.getByRole('button', { name: /^create department$/i }));

    await waitFor(() => {
      expect(createDeptSpy).toHaveBeenCalledWith({
        name: 'Cybersecurity',
        code: 'CYB',
        faculty: undefined,
        finalLevel: 400,
        levels: [100, 200, 300, 400],
      });
      expect(onDeptCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'dept-new-001',
          name: 'Cybersecurity',
          code: 'CYB',
        })
      );
    });

    // Form data should be preserved!
    expect((screen.getByPlaceholderText(/e\.g\. adebayo babatunde/i) as HTMLInputElement).value).toBe('Alice Smith');
  });

  it('5. Capturer Capability: calls real endpoint POST /students/:id/capturer-capability', async () => {
    const requestSpy = vi.spyOn(api as any, 'request').mockResolvedValue({
      success: true,
      captureCapability: true,
    });

    await api.assignSessionCapturer('stu-123', true);

    expect(requestSpy).toHaveBeenCalledWith(
      '/students/stu-123/capturer-capability',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ enabled: true }),
      })
    );
  });

  it('6. AccountManagementPage: renders Create Super Administrator button, collects details, requests step-up, and displays activation code', async () => {
    vi.spyOn(api, 'getAdminUsers').mockResolvedValue({
      items: [
        {
          id: 'usr-1',
          email: 'superadmin@institution.edu',
          fullName: 'Super Administrator',
          role: 'SUPER_ADMINISTRATOR',
          status: 'ACTIVE',
        },
      ],
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });

    const inviteSpy = vi.spyOn(api, 'inviteSuperAdmin').mockResolvedValue({
      id: 'usr-sa-new',
      username: 'new_sa',
      email: 'new_sa@institution.edu',
      activationCode: '4K9P-8M7Q-2V8X',
      expiresAt: '2026-11-21T12:00:00.000Z',
    });

    render(
      <MemoryRouter>
        <AccountManagementPage />
      </MemoryRouter>
    );

    // Verify "Create Super Administrator" button is present
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /create super administrator/i })).toBeTruthy();
    });

    // Click "Create Super Administrator" to open creation modal
    fireEvent.click(screen.getByRole('button', { name: /create super administrator/i }));

    // Fill the modal form
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. john/i), { target: { value: 'Jane' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. doe/i), { target: { value: 'Smith' } });
    fireEvent.change(screen.getByPlaceholderText(/superadmin@institution\.edu/i), {
      target: { value: 'new_sa@institution.edu' },
    });

    // Submit form -> triggers Step-Up Re-Authentication modal
    fireEvent.click(screen.getByRole('button', { name: /continue to re-authenticate/i }));

    // Verify Step-Up modal appears
    await waitFor(() => {
      expect(screen.getByText(/verify to continue/i)).toBeTruthy();
      expect(screen.getByText(/create super administrator: new_sa@institution\.edu/i)).toBeTruthy();
    });

    // Re-authenticate with password
    const stepUpSpy = vi.spyOn(api, 'stepUp').mockResolvedValue({
      stepUpToken: 'mock-stepup-jwt',
      expiresAt: Math.floor(Date.now() / 1000) + 900,
    } as any);

    fireEvent.change(screen.getByPlaceholderText('••••••••••••'), { target: { value: 'SuperAdminPass123!' } });
    fireEvent.click(screen.getByRole('button', { name: /confirm & proceed/i }));

    // Verify inviteSuperAdmin was called
    await waitFor(() => {
      expect(inviteSpy).toHaveBeenCalledWith({
        firstName: 'Jane',
        lastName: 'Smith',
        email: 'new_sa@institution.edu',
        phone: '',
      });
    });

    // Verify copyable activation code display modal is shown
    await waitFor(() => {
      expect(screen.getByText(/super administrator account created/i)).toBeTruthy();
      expect(screen.getByText('4K9P-8M7Q-2V8X')).toBeTruthy();
      expect(screen.getByRole('button', { name: /copy code/i })).toBeTruthy();
    });
  });

  it('7. Institutional Policies: saveInstitutionalPolicies sends PUT /policies/batch and getPolicies parses accurately', async () => {
    const requestSpy = vi.spyOn(api as any, 'request').mockResolvedValue([
      {
        id: 'pol-1',
        type: 'ATTENDANCE_THRESHOLD',
        scopeLevel: 'INSTITUTION',
        config: { minimumPercentage: 75 },
        version: 1,
        effectiveFrom: '2026-09-01T00:00:00.000Z',
      },
      {
        id: 'pol-2',
        type: 'INSTITUTION_SETTINGS',
        scopeLevel: 'INSTITUTION',
        config: { sessionTimeoutMinutes: 120, minimumBiometricFingers: 4 },
        version: 1,
        effectiveFrom: '2026-09-01T00:00:00.000Z',
      },
    ]);

    const policies = await api.getPolicies();
    expect(requestSpy).toHaveBeenCalledWith('/policies');
    expect(policies.some(p => p.type === 'attendance_threshold' && p.value === 75)).toBe(true);

    // Now test saveInstitutionalPolicies
    await api.saveInstitutionalPolicies([
      {
        type: 'attendance_threshold',
        value: 70,
        scope: 'institution',
      },
    ]);

    expect(requestSpy).toHaveBeenCalledWith(
      '/policies/batch',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({
          policies: [
            {
              type: 'attendance_threshold',
              value: 70,
              scope: 'institution',
            },
          ],
        }),
      })
    );
  });
});
