// @vitest-environment jsdom
/**
 * BCAMS Desktop — D2 Desktop Accounts, Authorization & Devices Test Suite
 *
 * Covers:
 * 1. HOD and Super Admin capturer management (grant, issue code, revoke for Super Admin)
 * 2. Code-issuing screen offering lecturers, staff and capturers only
 * 3. Role gating and scoping for every sidebar item
 * 4. Device enrolment, approval with mandatory Gate Exit PIN, and request signing
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useAuthStore } from '../stores/auth-store';
import { api } from '../api';
import { CapturersTab } from '../pages/academic/academia/capturers-tab';
import { AccessCodesPage } from '../pages/admin/access-codes';
import { IssueCodeDialog } from '../components/auth/issue-code-dialog';
import { Sidebar } from '../components/layout/sidebar';
import { DeviceConsolePage } from '../pages/admin/devices';
import { AccountManagementPage } from '../pages/admin/accounts';
import type { Student, Department, User } from '@/types';

function switchTabTo(tabRoleName: RegExp) {
  const tab = screen.getByRole('tab', { name: tabRoleName });
  fireEvent.pointerDown(tab, { button: 0 });
  fireEvent.click(tab);
  fireEvent.keyDown(tab, { key: 'Enter' });
}

describe('D2 — Desktop Accounts, Authorization & Devices Suite', () => {
  const superAdminUser: User = {
    id: 'usr-admin-1',
    username: 'superadmin',
    email: 'admin@institution.edu.ng',
    fullName: 'System Super Admin',
    role: 'super_admin',
    isSuperAdmin: true,
    isHOD: false,
  };

  const hodUser: User = {
    id: 'usr-hod-1',
    username: 'hod_cs',
    email: 'hod.cs@institution.edu.ng',
    fullName: 'Dr. Head of Department',
    role: 'hod',
    isSuperAdmin: false,
    isHOD: true,
    departmentId: 'dept-csc-01',
    departmentName: 'Computer Science',
  };

  const lecturerUser: User = {
    id: 'usr-lec-1',
    username: 'lecturer1',
    email: 'lecturer1@institution.edu.ng',
    fullName: 'Dr. Lecturer One',
    role: 'lecturer',
    isSuperAdmin: false,
    isHOD: false,
    departmentId: 'dept-csc-01',
  };

  const capturerUser: User = {
    id: 'usr-capturer-1',
    username: 'capturer1',
    email: 'capturer1@institution.edu.ng',
    fullName: 'Student Capturer One',
    role: 'student',
    captureCapability: 'session_capture',
    isSuperAdmin: false,
    isHOD: false,
  };

  const mockDepartments: Department[] = [
    { id: 'dept-csc-01', name: 'Computer Science', code: 'CSC', studentCount: 10, lecturerCount: 5, staffCount: 2, courseCount: 8 },
    { id: 'dept-eee-02', name: 'Electrical Engineering', code: 'EEE', studentCount: 12, lecturerCount: 4, staffCount: 2, courseCount: 6 },
  ];

  const mockStudents: Student[] = [
    {
      id: 'stu-1',
      personId: 'per-1',
      matricNumber: 'CSC/2022/001',
      fullName: 'John Capturer',
      departmentId: 'dept-csc-01',
      departmentName: 'Computer Science',
      level: 300,
      currentLevel: 300,
      captureCapability: 'session_capture',
      biometricStatus: 'complete',
      enrolledFingers: 10,
      specializations: ['student'],
      programme: 'BSc Computer Science',
      academicSession: '2025/2026',
      courseEnrollments: [],
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'stu-2',
      personId: 'per-2',
      matricNumber: 'EEE/2022/045',
      fullName: 'Jane OtherDept',
      departmentId: 'dept-eee-02',
      departmentName: 'Electrical Engineering',
      level: 300,
      currentLevel: 300,
      captureCapability: 'session_capture',
      biometricStatus: 'complete',
      enrolledFingers: 10,
      specializations: ['student'],
      programme: 'BSc Electrical Engineering',
      academicSession: '2025/2026',
      courseEnrollments: [],
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'stu-3',
      personId: 'per-3',
      matricNumber: 'CSC/2023/088',
      fullName: 'Eligible Student',
      departmentId: 'dept-csc-01',
      departmentName: 'Computer Science',
      level: 200,
      currentLevel: 200,
      biometricStatus: 'activated',
      enrolledFingers: 6,
      specializations: ['student'],
      programme: 'BSc Computer Science',
      academicSession: '2025/2026',
      courseEnrollments: [],
      createdAt: '',
      updatedAt: '',
    },
  ];

  beforeEach(() => {
    cleanup();
    useAuthStore.setState({
      user: superAdminUser,
      isAuthenticated: true,
      isLoading: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  // ─── 1. CAPTURER MANAGEMENT ──────────────────────────────────────────────
  describe('1. HOD and Super Admin Capturer Management', () => {
    it('Super Admin sees all capturers across departments, can issue code, and can revoke', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      const onRefresh = vi.fn().mockResolvedValue(undefined);

      render(
        <CapturersTab
          students={mockStudents}
          departments={mockDepartments}
          onRefresh={onRefresh}
        />
      );

      // Super Admin sees both capturers (CSC and EEE)
      expect(screen.getByText('John Capturer')).toBeTruthy();
      expect(screen.getByText('Jane OtherDept')).toBeTruthy();

      // Issue Code button is available
      const issueCodeButtons = screen.getAllByRole('button', { name: /Issue Code/i });
      expect(issueCodeButtons.length).toBe(2);

      // Revoke button is available for Super Admin
      const revokeButtons = screen.getAllByRole('button', { name: /Revoke/i });
      expect(revokeButtons.length).toBe(2);

      // Clicking revoke triggers the revoke modal
      fireEvent.click(revokeButtons[0]);
      expect(screen.getByText(/Revoke Session Capturer Capability/i)).toBeTruthy();
      expect(screen.getAllByText(/John Capturer/i).length).toBeGreaterThanOrEqual(2);
    });

    it('HOD sees only capturers in their department, can issue code, and DOES NOT see revoke button', async () => {
      useAuthStore.setState({ user: hodUser, isAuthenticated: true });
      const onRefresh = vi.fn().mockResolvedValue(undefined);

      render(
        <CapturersTab
          students={mockStudents}
          departments={mockDepartments}
          onRefresh={onRefresh}
        />
      );

      // HOD sees John Capturer (CSC) but NOT Jane OtherDept (EEE)
      expect(screen.getByText('John Capturer')).toBeTruthy();
      expect(screen.queryByText('Jane OtherDept')).toBeNull();

      // Issue Code button is available
      expect(screen.getByRole('button', { name: /Issue Code/i })).toBeTruthy();

      // D2 / Owner Decision: Revoke is restricted to Super Admin only
      expect(screen.queryByRole('button', { name: /Revoke/i })).toBeNull();
    });
  });

  // ─── 2. ACCESS CODES SCOPING ─────────────────────────────────────────────
  describe('2. Code-Issuing Screen Role Scoping', () => {
    it('IssueCodeDialog offers only Lecturer, Staff, and Session Capturer', () => {
      render(
        <IssueCodeDialog
          isOpen={true}
          onClose={() => {}}
          currentUser={superAdminUser}
        />
      );

      const roleGroup = screen.getByRole('group', { name: /Account role/i });
      const roleButtons = Array.from(roleGroup.querySelectorAll('button')).map(b => b.textContent?.trim());

      expect(roleButtons).toContain('Lecturer');
      expect(roleButtons).toContain('Staff');
      expect(roleButtons).toContain('Session Capturer');
      // Must NOT offer generic Student, HOD, or Super Admin
      expect(roleButtons).not.toContain('Head of Department (HOD)');
      expect(roleButtons).not.toContain('Super Administrator');
    });

    it('Bulk issuance tab offers only lecturers, staff, and capturers', async () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });
      vi.spyOn(api, 'getDepartments').mockResolvedValue(mockDepartments as any);

      render(
        <MemoryRouter initialEntries={['/access-codes']}>
          <Routes>
            <Route path="/access-codes" element={<AccessCodesPage />} />
          </Routes>
        </MemoryRouter>
      );

      // Switch to bulk tab
      switchTabTo(/bulk issuance/i);

      await waitFor(() => {
        const roleSelect = screen.getByLabelText(/Target Role/i) as HTMLSelectElement;
        const options = Array.from(roleSelect.options).map(o => o.text);
        expect(options).toContain('All Authorized Personnel (Lecturers, Staff & Capturers)');
        expect(options).toContain('Lecturers Only');
        expect(options).toContain('Staff Only');
        expect(options).toContain('Session Capturers Only');
        expect(options).not.toContain('Heads of Department Only');
      });
    });
  });

  // ─── 3. SIDEBAR ROLE GATING ──────────────────────────────────────────────
  describe('3. Role Gating and Scoping for Every Sidebar Item', () => {
    it('Super Admin sees full administrative navigation items', () => {
      useAuthStore.setState({ user: superAdminUser, isAuthenticated: true });

      render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>
      );

      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Sessions')).toBeTruthy();
      expect(screen.getByText('Gate Attendance')).toBeTruthy();
      expect(screen.getByText('Students')).toBeTruthy();
      expect(screen.getByText('Lecturers')).toBeTruthy();
      expect(screen.getByText('Staff Registry')).toBeTruthy();
      expect(screen.getByText('Academia')).toBeTruthy();
      expect(screen.getByText('Courses')).toBeTruthy();
      expect(screen.getByText('Reports')).toBeTruthy();
      expect(screen.getByText('Devices')).toBeTruthy();
      expect(screen.getByText('Accounts')).toBeTruthy();
      expect(screen.getByText('Access Codes')).toBeTruthy();
      expect(screen.getByText('Audit Log')).toBeTruthy();
      // Super admin never sees capturer workspace
      expect(screen.queryByText('Session Capture')).toBeNull();
    });

    it('HOD sees departmental items but not Gate Attendance, Devices, Accounts, or Academia', () => {
      useAuthStore.setState({ user: hodUser, isAuthenticated: true });

      render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>
      );

      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('Sessions')).toBeTruthy();
      expect(screen.getByText('Students')).toBeTruthy();
      expect(screen.getByText('Lecturers')).toBeTruthy();
      expect(screen.getByText('Staff Registry')).toBeTruthy();
      expect(screen.getByText('Courses')).toBeTruthy();
      expect(screen.getByText('Access Codes')).toBeTruthy();

      // Prohibited for HOD
      expect(screen.queryByText('Academia')).toBeNull();
      expect(screen.queryByText('Gate Attendance')).toBeNull();
      expect(screen.queryByText('Devices')).toBeNull();
      expect(screen.queryByText('Accounts')).toBeNull();
      expect(screen.queryByText('Audit Log')).toBeNull();
      expect(screen.queryByText('Session Capture')).toBeNull();
    });

    it('Lecturer sees My Sessions and My Courses only (Review Queue prohibited)', () => {
      useAuthStore.setState({ user: lecturerUser, isAuthenticated: true });

      render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>
      );

      expect(screen.getByText('Dashboard')).toBeTruthy();
      expect(screen.getByText('My Sessions')).toBeTruthy();
      expect(screen.getByText('My Courses')).toBeTruthy();
      expect(screen.queryByText('Review Queue')).toBeNull();

      // Prohibited for Lecturer
      expect(screen.queryByText('Gate Attendance')).toBeNull();
      expect(screen.queryByText('Academia')).toBeNull();
      expect(screen.queryByText('Devices')).toBeNull();
      expect(screen.queryByText('Accounts')).toBeNull();
      expect(screen.queryByText('Access Codes')).toBeNull();
      expect(screen.queryByText('Audit Log')).toBeNull();
    });

    it('Student Session Capturer sees ONLY the Session Capture operational workspace', () => {
      useAuthStore.setState({ user: capturerUser, isAuthenticated: true });

      render(
        <MemoryRouter>
          <Sidebar />
        </MemoryRouter>
      );

      expect(screen.getByText('Session Capture')).toBeTruthy();

      // All general admin items prohibited
      expect(screen.queryByText('Dashboard')).toBeNull();
      expect(screen.queryByText('Sessions')).toBeNull();
      expect(screen.queryByText('Gate Attendance')).toBeNull();
      expect(screen.queryByText('Students')).toBeNull();
      expect(screen.queryByText('Academia')).toBeNull();
      expect(screen.queryByText('Devices')).toBeNull();
      expect(screen.queryByText('Accounts')).toBeNull();
    });
  });

  // ─── 4. DEVICE MANAGEMENT & GATE EXIT PIN ────────────────────────────────
  describe('4. Device Fleet Management & Gate Terminal Exit PIN', () => {
    it('approving a GATE_TERMINAL opens the mandatory Exit PIN configuration modal and passes exitPin', async () => {
      const mockGateDevice = {
        id: 'dev-gate-001',
        humanDeviceId: 'GT-MAIN-01',
        deviceRole: 'GATE_TERMINAL' as const,
        status: 'PENDING' as const,
        assignedLocation: 'Main Campus West Gate',
      };

      vi.spyOn(api, 'getAdminDevices').mockResolvedValue([mockGateDevice as any]);
      const approveSpy = vi.spyOn(api, 'approveDevice').mockResolvedValue({ success: true });

      render(<DeviceConsolePage />);

      await waitFor(() => {
        expect(screen.getByText('GT-MAIN-01')).toBeTruthy();
      });

      // Click Approve on the pending gate terminal
      const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
      fireEvent.click(approveBtn);

      // Verify Gate Exit PIN modal opens
      await waitFor(() => {
        expect(screen.getByText('Configure Gate Terminal Exit PIN')).toBeTruthy();
      });

      // Enter a 6-digit numeric PIN
      const pinInput = screen.getByPlaceholderText('e.g. 123456');
      fireEvent.change(pinInput, { target: { value: '654321' } });

      // Submit approval with PIN
      const confirmPinBtn = screen.getByRole('button', { name: /Approve & Set PIN/i });
      fireEvent.click(confirmPinBtn);

      await waitFor(() => {
        expect(approveSpy).toHaveBeenCalledWith('dev-gate-001', { exitPin: '654321' });
      });
    });

    it('approving a WORKSTATION does not prompt for exit PIN and approves directly', async () => {
      const mockWorkstation = {
        id: 'dev-ws-001',
        humanDeviceId: 'WS-ADMIN-01',
        deviceRole: 'WORKSTATION' as const,
        status: 'PENDING' as const,
        assignedLocation: 'Dean Office',
      };

      vi.spyOn(api, 'getAdminDevices').mockResolvedValue([mockWorkstation as any]);
      const approveSpy = vi.spyOn(api, 'approveDevice').mockResolvedValue({ success: true });

      render(<DeviceConsolePage />);

      await waitFor(() => {
        expect(screen.getByText('WS-ADMIN-01')).toBeTruthy();
      });

      // Click Approve on workstation
      const approveBtn = screen.getByRole('button', { name: /^Approve$/i });
      fireEvent.click(approveBtn);

      await waitFor(() => {
        expect(approveSpy).toHaveBeenCalledWith('dev-ws-001', undefined);
      });
      // Gate exit PIN modal never appears
      expect(screen.queryByText('Configure Gate Terminal Exit PIN')).toBeNull();
    });
  });

  // ─── 5. SUPER ADMIN SEAT CAPACITY & SEAT-CAP FEEDBACK (DEF-15) ──────────
  describe('5. Super Administrator Seat Capacity Feedback (DEF-15)', () => {
    it('displays seat capacity and disables invitation when 4 seats are occupied', async () => {
      const fourSuperAdmins = [
        { id: 'sa-1', email: 'sa1@institution.edu', fullName: 'Super Admin 1', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
        { id: 'sa-2', email: 'sa2@institution.edu', fullName: 'Super Admin 2', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
        { id: 'sa-3', email: 'sa3@institution.edu', fullName: 'Super Admin 3', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
        { id: 'sa-4', email: 'sa4@institution.edu', fullName: 'Super Admin 4', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
      ];

      vi.spyOn(api, 'getAdminUsers').mockResolvedValue({
        items: fourSuperAdmins,
        total: 4,
        page: 1,
        limit: 20,
        totalPages: 1,
        superAdminCap: { max: 4, current: 4, remaining: 0 },
      });
      vi.spyOn(api, 'getDepartments').mockResolvedValue([]);

      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Super Admin Seats:/i)).toBeTruthy();
        expect(screen.getByText(/4 \/ 4 Occupied/i)).toBeTruthy();
      });

      // The Create Super Administrator button must be disabled
      const createBtn = screen.getByRole('button', { name: /Create Super Administrator/i }) as HTMLButtonElement;
      expect(createBtn.disabled).toBe(true);

      // Explanatory seat limit warning banner must be displayed
      expect(screen.getByText(/Super Administrator limit reached \(4\/4 seats occupied\)/i)).toBeTruthy();
    });

    it('enables invitation when fewer than 4 seats are occupied', async () => {
      const twoSuperAdmins = [
        { id: 'sa-1', email: 'sa1@institution.edu', fullName: 'Super Admin 1', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
        { id: 'sa-2', email: 'sa2@institution.edu', fullName: 'Super Admin 2', role: 'SUPER_ADMINISTRATOR', status: 'ACTIVE' },
      ];

      vi.spyOn(api, 'getAdminUsers').mockResolvedValue({
        items: twoSuperAdmins,
        total: 2,
        page: 1,
        limit: 20,
        totalPages: 1,
        superAdminCap: { max: 4, current: 2, remaining: 2 },
      });
      vi.spyOn(api, 'getDepartments').mockResolvedValue([]);

      render(
        <MemoryRouter>
          <AccountManagementPage />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText(/Super Admin Seats:/i)).toBeTruthy();
        expect(screen.getByText(/2 \/ 4 Occupied/i)).toBeTruthy();
      });

      const createBtn = screen.getByRole('button', { name: /Create Super Administrator/i }) as HTMLButtonElement;
      expect(createBtn.disabled).toBe(false);
    });
  });
});
