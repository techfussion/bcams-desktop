// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '@/components/layout/sidebar';
import { RoleGuard } from '@/components/common/role-guard';
import { DashboardPage } from '@/pages/dashboard';
import { CoursesPage } from '@/pages/academic/courses';
import { SyncHealthPage } from '@/pages/admin/sync-health';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { api } from '@/api';

describe('BCAMS Batch 6 Part B — Role Scoping, Dashboards & Courses', () => {
  beforeEach(() => {
    cleanup();
    vi.restoreAllMocks();

    useAcademicSessionStore.setState({
      sessions: [
        {
          id: 'sess-2025',
          name: '2025/2026',
          startDate: '2025-09-01',
          endDate: '2026-07-31',
          isCurrent: true,
        },
      ],
      activeSession: {
        id: 'sess-2025',
        name: '2025/2026',
        startDate: '2025-09-01',
        endDate: '2026-07-31',
        isCurrent: true,
      },
      fetchSessions: vi.fn().mockResolvedValue([]),
    } as any);
  });

  it('B1/B5: HOD dashboard removes Pending Sync, Local Client Synchronization, and Today\'s Attendance cards without layout gaps', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'hod-csc-1',
        email: 'hod.csc.dev@institution.edu',
        fullName: 'Prof. Chidi Eze',
        role: 'hod',
        departmentId: 'dept-csc',
      } as any,
    });

    vi.spyOn(api, 'getDashboardStats').mockResolvedValue({
      totalStudents: 24,
      totalStaff: 8,
      totalLecturers: 5,
      enrollmentComplete: 18,
      activeSessions: 2,
      averageAttendanceRate: 33,
    });
    vi.spyOn(api, 'getSessions').mockResolvedValue([]);

    const { container } = render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Department Students')).toBeTruthy();
      expect(screen.getByText('Department Staff')).toBeTruthy();
      expect(screen.getByText('Active Sessions')).toBeTruthy();
      expect(screen.getByText('Avg Attendance')).toBeTruthy();
      expect(screen.getByText('33%')).toBeTruthy();
    });

    expect(screen.queryByText('Pending Sync')).toBeNull();
    expect(screen.queryByText('Local Client Synchronization')).toBeNull();
    expect(screen.queryByText("Today's Attendance")).toBeNull();
    expect(screen.queryByText("Today's Clock-Ins")).toBeNull();
    expect(screen.queryByText("Today's Gate Records")).toBeNull();

    // Recent Sessions takes full 5 columns when HOD right column is removed
    expect(container.querySelector('.lg\\:col-span-5')).toBeTruthy();
  });

  it('B2: Sidebar and /sync-health RoleGuard permit Super Admin and block HOD', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'hod-csc-1',
        email: 'hod.csc.dev@institution.edu',
        fullName: 'Prof. Chidi Eze',
        role: 'hod',
        departmentId: 'dept-csc',
      } as any,
    });

    const { rerender } = render(
      <MemoryRouter initialEntries={['/sync-health']}>
        <Sidebar />
        <RoleGuard roles={['super_admin']}>
          <SyncHealthPage />
        </RoleGuard>
      </MemoryRouter>,
    );

    expect(screen.queryByText('Sync Health')).toBeNull();
    expect(screen.queryByText('Sync Health & Fleet Telemetry')).toBeNull();

    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'sa-1',
        email: 'superadmin.dev@institution.edu',
        fullName: 'Super Admin',
        role: 'super_admin',
      } as any,
    });
    vi.spyOn(api, 'getSyncHealthOverview').mockResolvedValue({
      devices: [],
      summary: { totalDevices: 0, activeDevicesCount: 0, pendingSyncDevicesCount: 0, totalChainBreaks: 0, totalRejectedEvents: 0 },
    } as any);
    vi.spyOn(api, 'getAlerts').mockResolvedValue({ alerts: [], summary: {} } as any);

    rerender(
      <MemoryRouter initialEntries={['/sync-health']}>
        <Sidebar />
        <RoleGuard roles={['super_admin']}>
          <SyncHealthPage />
        </RoleGuard>
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Sync Health')).toBeTruthy();
      expect(screen.getByText('Sync Health & Fleet Telemetry')).toBeTruthy();
    });
  });

  it('B3/B5: Lecturer dashboard removes Today\'s Attendance and loads cross-dept My Teaching Portfolio for active session', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'lec-csc-1',
        staffPersonId: 'person-lec-csc-1',
        email: 'lecturer.csc.dev@institution.edu',
        fullName: 'Dr. Amina Bello',
        role: 'lecturer',
        departmentId: 'dept-csc',
      } as any,
    });

    vi.spyOn(api, 'getDashboardStats').mockResolvedValue({
      activeSessions: 1,
      averageAttendanceRate: 100,
    });
    vi.spyOn(api, 'getSessions').mockResolvedValue([]);
    const getCoursesSpy = vi.spyOn(api, 'getCourses').mockResolvedValue([
      {
        id: 'c1',
        code: 'CSC 301',
        title: 'Operating Systems',
        creditUnits: 3,
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        status: 'active',
        isOfferedInSession: true,
        academicSession: '2025/2026',
      } as any,
      {
        id: 'c2',
        code: 'MTH 201',
        title: 'Linear Algebra II',
        creditUnits: 3,
        departmentId: 'dept-mth',
        departmentName: 'Mathematics',
        status: 'active',
        isOfferedInSession: true,
        academicSession: '2025/2026',
      } as any,
    ]);

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Assigned Courses')).toBeTruthy();
      expect(screen.getByText('My Teaching Portfolio')).toBeTruthy();
      expect(screen.getByText('CSC 301')).toBeTruthy();
      expect(screen.getByText('MTH 201')).toBeTruthy();
      expect(screen.getByText('100%')).toBeTruthy();
    });

    expect(screen.queryByText("Today's Attendance")).toBeNull();
    // Critical: do not exclude cross-dept courses via user.departmentId
    expect(getCoursesSpy).toHaveBeenCalledWith(undefined, 'person-lec-csc-1', '2025/2026');
  });

  it('B4: Courses page displays assigned courses including cross-department courses for Lecturer', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'lec-csc-1',
        staffPersonId: 'person-lec-csc-1',
        email: 'lecturer.csc.dev@institution.edu',
        fullName: 'Dr. Amina Bello',
        role: 'lecturer',
        departmentId: 'dept-csc',
      } as any,
    });

    vi.spyOn(api, 'getCourses').mockResolvedValue([
      {
        id: 'c1',
        code: 'CSC 301',
        title: 'Assigned CSC Course',
        creditUnits: 3,
        departmentId: 'dept-csc',
        departmentName: 'Computer Science',
        status: 'active',
        isOfferedInSession: true,
        academicSession: '2025/2026',
      } as any,
      {
        id: 'c2',
        code: 'MTH 201',
        title: 'Cross-Dept Maths Course',
        creditUnits: 3,
        departmentId: 'dept-mth',
        departmentName: 'Mathematics',
        status: 'active',
        isOfferedInSession: true,
        academicSession: '2025/2026',
      } as any,
    ]);
    vi.spyOn(api, 'getDepartments').mockResolvedValue([]);
    const getLecturersSpy = vi.spyOn(api, 'getLecturers').mockResolvedValue([]);

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('CSC 301')).toBeTruthy();
      expect(screen.getByText('MTH 201')).toBeTruthy();
    });
    expect(getLecturersSpy).not.toHaveBeenCalled();
  });

  it('B5: Super Admin dashboard retains Today\'s Attendance, Today\'s Clock-Ins, and institution Avg Attendance', async () => {
    useAuthStore.setState({
      isAuthenticated: true,
      isLoading: false,
      user: {
        id: 'sa-1',
        email: 'superadmin.dev@institution.edu',
        fullName: 'Super Admin',
        role: 'super_admin',
      } as any,
    });

    vi.spyOn(api, 'getDashboardStats').mockResolvedValue({
      totalStudents: 60,
      enrollmentComplete: 45,
      totalStaff: 14,
      totalLecturers: 10,
      activeSessions: 3,
      todayAttendance: 12,
      todayClockIns: 5,
      averageAttendanceRate: 40,
    });
    vi.spyOn(api, 'getSessions').mockResolvedValue([]);
    vi.spyOn(api, 'getDailyClockRecords').mockResolvedValue([]);

    render(
      <MemoryRouter>
        <DashboardPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText('Total Students')).toBeTruthy();
      expect(screen.getByText("Today's Attendance")).toBeTruthy();
      expect(screen.getByText("Today's Clock-Ins")).toBeTruthy();
      expect(screen.getByText('40%')).toBeTruthy();
    });
  });
});

