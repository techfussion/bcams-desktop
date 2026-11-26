// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AccountManagementPage } from '@/pages/admin/accounts';
import { IssueCodeDialog } from '@/components/auth/issue-code-dialog';
import { AuditViewerPage } from '@/pages/admin/audit';
import { AccessCodesPage } from '@/pages/admin/access-codes';
import { api } from '@/api';
import { useAuthStore } from '@/stores/auth-store';
import { useSyncStore } from '@/stores/sync-store';
import { formatDisplayUsername } from '@/lib/username';

describe('BCAMS Batch 6 Part C — Accounts, Access Codes, Usernames & Audit Viewer', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'sa-1',
        email: 'oakmont@gmail.com',
        username: 'oakmontlab',
        fullName: 'Oakmont Lab',
        role: 'super_admin',
        isSuperAdmin: true,
      } as any,
    });
    useSyncStore.setState({ connection: 'online' });
  });

  afterEach(() => {
    cleanup();
  });

  it('C1/C2/C4: Accounts table shows — for SA department, HOD role for HOD lecturer, and canonical display usernames', async () => {
    vi.spyOn(api, 'getDepartments').mockResolvedValue([]);
    vi.spyOn(api, 'getAdminUsers').mockResolvedValue({
      total: 3,
      page: 1,
      limit: 20,
      totalPages: 1,
      superAdminCap: { max: 4, current: 1, remaining: 3 },
      items: [
        {
          id: 'u-sa',
          email: 'oakmont@gmail.com',
          username: 'oakmontlab',
          fullName: 'Oakmont Lab',
          role: 'SUPER_ADMINISTRATOR',
          status: 'ACTIVE',
          departmentId: null,
          departmentName: null,
        },
        {
          id: 'u-hod',
          email: '',
          username: 'LEC/0006',
          displayUsername: 'LEC/0006',
          identifier: 'LEC/0006',
          fullName: 'Titilayo Oyewole',
          role: 'HOD',
          status: 'ACTIVE',
          departmentId: 'dept-nsc',
          departmentName: 'Nursing Science',
        },
        {
          id: 'u-stu',
          email: '',
          username: '22_nsc_1012',
          displayUsername: '22/NSC/1012',
          identifier: '22/NSC/1012',
          fullName: 'Bukola Ononivami',
          role: 'STUDENT',
          status: 'ACTIVE',
          departmentId: 'dept-nsc',
          departmentName: 'Nursing Science',
        },
      ],
    });

    render(
      <MemoryRouter>
        <AccountManagementPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Oakmont Lab')).toBeTruthy();
      expect(screen.getByText('Titilayo Oyewole')).toBeTruthy();
      expect(screen.getByText('Bukola Ononivami')).toBeTruthy();
    });

    // Never "All Departments"
    expect(screen.queryByText(/All Departments/i)).toBeNull();
    // Derived HOD badge + actual department
    expect(screen.getByText('HOD')).toBeTruthy();
    expect(screen.getAllByText('Nursing Science').length).toBeGreaterThanOrEqual(2);
    // Super Admin shows "—" and keeps chosen username
    expect(screen.getByText('oakmontlab')).toBeTruthy();
    // Standard slash display for legacy 22_nsc_1012
    expect(screen.getByText('22/NSC/1012')).toBeTruthy();
    expect(screen.queryByText('22_nsc_1012')).toBeNull();
  });

  it('C3/C4: IssueCodeDialog removes manual-identifier mode and loads paginated list on search focus without typing', async () => {
    const searchSpy = vi.spyOn(api, 'searchCandidates').mockResolvedValue({
      count: 1,
      total: 12,
      page: 1,
      limit: 10,
      totalPages: 2,
      results: [
        {
          personId: 'p-1',
          accountId: 'a-1',
          username: '22_nsc_1012',
          displayUsername: '22/NSC/1012',
          fullName: 'Bukola Ononivami',
          identifier: '22/NSC/1012',
          departmentName: 'Nursing Science',
          role: 'STUDENT',
          status: 'ACTIVE',
          hasActiveCode: false,
          eligible: true,
        },
      ],
    });
    vi.spyOn(api, 'issueCode').mockResolvedValue({
      accountId: 'a-1',
      username: '22_nsc_1012',
      displayUsername: '22/NSC/1012',
      identifier: '22/NSC/1012',
      role: 'STUDENT',
      status: 'ACTIVE',
      isReset: true,
      code: 'ABCD-EFGH-JKMN',
      expiresAt: '2026-12-01T00:00:00.000Z',
    } as any);

    render(
      <IssueCodeDialog
        isOpen={true}
        onClose={vi.fn()}
        currentUser={{ id: 'sa-1', role: 'super_admin', isSuperAdmin: true } as any}
      />,
    );

    // Manual identifier toggle removed
    expect(screen.queryByText(/Enter identifier manually/i)).toBeNull();

    // Focus search box without typing -> loads paginated role list
    const searchInput = screen.getByLabelText(/Find Candidate Account/i);
    fireEvent.focus(searchInput);

    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          q: undefined,
          role: 'CAPTURER',
          page: 1,
          limit: 10,
        }),
      );
      expect(screen.getByText(/Bukola Ononivami/i)).toBeTruthy();
      expect(screen.getByText(/Page 1 of 2 \(12 total\)/i)).toBeTruthy();
    });

    // Switch role to Lecturer -> queries LECTURER on next focus
    fireEvent.click(screen.getByRole('button', { name: 'Lecturer' }));
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          q: undefined,
          role: 'LECTURER',
          page: 1,
          limit: 10,
        }),
      );
    });

    // Select candidate and issue code -> displays 22/NSC/1012, never 22_nsc_1012
    fireEvent.click(screen.getByText(/Bukola Ononivami/i));
    fireEvent.click(screen.getByRole('button', { name: /^issue code$/i }));

    await waitFor(() => {
      expect(screen.getByText('Access Code Generated')).toBeTruthy();
      expect(screen.getAllByText('22/NSC/1012').length).toBeGreaterThanOrEqual(1);
      expect(screen.queryByText('22_nsc_1012')).toBeNull();
    });
  });

  it('C4: shared formatDisplayUsername converts underscore institutional usernames cleanly', () => {
    expect(formatDisplayUsername('22_nsc_1012', '22/NSC/1012', 'STUDENT')).toBe('22/NSC/1012');
    expect(formatDisplayUsername('22_nsc_1012')).toBe('22/NSC/1012');
    expect(formatDisplayUsername('oakmontlab', null, 'SUPER_ADMINISTRATOR')).toBe('oakmontlab');
  });

  it('C5: AuditViewerPage maps backend { items, total } response cleanly and renders rows instead of "No records found"', async () => {
    // Simulate api.request returning backend shape { items, total } through api.getAuditLogs
    vi.spyOn(api as any, 'request').mockImplementation(async (...args: unknown[]) => {
      const endpoint = String(args[0] ?? '');
      if (endpoint.startsWith('/audit-logs/verify')) {
        return { verified: true, totalEntries: 65 };
      }
      if (endpoint.startsWith('/audit-logs/checkpoint')) {
        return null;
      }
      if (endpoint.startsWith('/audit-logs')) {
        return {
          items: [
            {
              id: 'aud-65',
              sequenceNumber: '65',
              action: 'AUTH_LOGIN_SUCCESS',
              entityType: 'UserAccount',
              entityId: 'acc-1',
              actorPerson: { firstName: 'Oakmont', lastName: 'Lab' },
              actorAccount: { id: 'acc-1', username: 'oakmontlab', email: 'oakmont@gmail.com' },
              createdAt: '2026-11-24T12:00:00.000Z',
            },
          ],
          count: 1,
          total: 65,
          page: 1,
          limit: 20,
        };
      }
      return null;
    });

    render(
      <MemoryRouter>
        <AuditViewerPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('AUTH_LOGIN_SUCCESS')).toBeTruthy();
      expect(screen.getByText('Oakmont Lab')).toBeTruthy();
      expect(screen.getByText(/Showing/i)).toBeTruthy();
      expect(screen.getByText('65')).toBeTruthy();
    });
    expect(screen.queryByText('No records found')).toBeNull();
  });
});

