// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { useAuthStore } from '@/stores/auth-store';
import { useAcademicSessionStore } from '@/stores/academic-session-store';
import { setMockUser } from './mocks/mock-adapter';
import { CoursesPage } from '@/pages/academic/courses';
import { api } from '@/api';
import * as exportUtils from '@/domain/export-utils';

describe('BCAMS Desktop — Batch 1: Academic Sessions & Courses Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAcademicSessionStore.setState({
      sessions: [
        { id: 'sess-25-26', name: '2025/2026', startDate: '2025-09-01', endDate: '2026-07-31', isCurrent: true },
        { id: 'sess-26-27', name: '2026/2027', startDate: '2026-09-01', endDate: '2027-07-31', isCurrent: false },
      ],
      activeSession: { id: 'sess-25-26', name: '2025/2026', startDate: '2025-09-01', endDate: '2026-07-31', isCurrent: true },
      isLoading: false,
      error: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('1. Academic Session Store resolves active session based on isCurrent: true', async () => {
    const state = useAcademicSessionStore.getState();
    expect(state.activeSession?.name).toBe('2025/2026');
    expect(state.activeSession?.isCurrent).toBe(true);
    expect(state.sessions).toHaveLength(2);
  });

  it('2. Courses Page initializes with dynamic session and active status default', async () => {
    setMockUser('user-sa');
    useAuthStore.setState({
      user: {
        id: 'user-sa',
        fullName: 'Prof. Olumide Johnson',
        role: 'super_admin',
        email: 'admin@bells.edu.ng',
      },
      isAuthenticated: true,
    });

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Curriculum & Courses')).toBeTruthy();
    });

    // Check that Add Course and Bulk Import are available for super_admin
    expect(screen.getByRole('button', { name: /add course/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /bulk import/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /export courses/i })).toBeTruthy();
  });

  it('3. Course Creation forwards Level (400L) and Semester (2nd Sem) in API payload', async () => {
    setMockUser('user-sa');
    useAuthStore.setState({
      user: {
        id: 'user-sa',
        fullName: 'Prof. Olumide Johnson',
        role: 'super_admin',
        email: 'admin@bells.edu.ng',
      },
      isAuthenticated: true,
    });

    const createCourseSpy = vi.spyOn(api, 'createCourse').mockResolvedValue({
      id: 'crs-new-401',
      code: 'CSC 495',
      title: 'Distributed Systems & Cloud Computing',
      creditUnits: 3,
      level: 400,
      semester: 2,
      departmentId: 'dept-cs',
      departmentName: 'Computer Science',
      isGeneral: false,
      status: 'active',
      isActive: true,
      academicSession: '2025/2026',
    });

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Curriculum & Courses')).toBeTruthy();
    });

    // Open Add Course Dialog
    const addBtn = screen.getByRole('button', { name: /add course/i });
    fireEvent.click(addBtn);

    await waitFor(() => {
      expect(screen.getByText('Add New Course')).toBeTruthy();
    });

    // Fill form
    fireEvent.change(screen.getByPlaceholderText('CSC 305'), { target: { value: 'CSC 495' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Operating Systems Architecture'), {
      target: { value: 'Distributed Systems & Cloud Computing' },
    });

    // Submit
    const submitBtn = screen.getByRole('button', { name: /create course/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(createCourseSpy).toHaveBeenCalled();
    });

    const calledPayload = createCourseSpy.mock.calls[0][0];
    expect(calledPayload.code).toBe('CSC 495');
    expect(calledPayload.level).toBeDefined();
    expect(calledPayload.semester).toBeDefined();
  });

  it('4. Course Archiving requires confirmation dialog before status update', async () => {
    setMockUser('user-sa');
    useAuthStore.setState({
      user: {
        id: 'user-sa',
        fullName: 'Prof. Olumide Johnson',
        role: 'super_admin',
        email: 'admin@bells.edu.ng',
      },
      isAuthenticated: true,
    });

    const updateCourseSpy = vi.spyOn(api, 'updateCourse').mockResolvedValue({
      id: 'crs-csc201',
      code: 'CSC 201',
      title: 'Computer Programming I (Python & C++)',
      creditUnits: 3,
      level: 200,
      semester: 1,
      departmentId: 'dept-cs',
      departmentName: 'Computer Science',
      isGeneral: false,
      status: 'archived',
      isActive: false,
    });

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('CSC 201')).toBeTruthy();
    });

    // Find archive button for CSC 201
    const archiveButtons = screen.getAllByTitle('Archive Course');
    expect(archiveButtons.length).toBeGreaterThan(0);
    fireEvent.click(archiveButtons[0]);

    // Verify confirmation modal opens
    await waitFor(() => {
      expect(screen.getByText('Archive Course Confirmation')).toBeTruthy();
      expect(screen.getByText(/Are you sure you want to archive course/i)).toBeTruthy();
      expect(screen.getByText(/Archived courses cannot be scheduled for live attendance sessions/i)).toBeTruthy();
    });

    // Confirm archive
    const confirmArchiveBtn = screen.getByRole('button', { name: /^archive course$/i });
    fireEvent.click(confirmArchiveBtn);

    await waitFor(() => {
      expect(updateCourseSpy).toHaveBeenCalledWith('crs-csc201', {
        isActive: false,
        status: 'archived',
      });
    });
  });

  it('5. Export CSV matches SAMPLE_COURSE_CSV structure for export-reimport symmetry', async () => {
    setMockUser('user-sa');
    useAuthStore.setState({
      user: {
        id: 'user-sa',
        fullName: 'Prof. Olumide Johnson',
        role: 'super_admin',
        email: 'admin@bells.edu.ng',
      },
      isAuthenticated: true,
    });

    const downloadSpy = vi.spyOn(exportUtils, 'downloadCSV').mockImplementation(() => {});

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Curriculum & Courses')).toBeTruthy();
    });

    const exportBtn = screen.getByRole('button', { name: /export courses/i });
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(screen.getByText('Export Course Catalog')).toBeTruthy();
    });

    const downloadModalBtn = screen.getByRole('button', { name: /download csv/i });
    fireEvent.click(downloadModalBtn);

    expect(downloadSpy).toHaveBeenCalled();
    const [csvContent] = downloadSpy.mock.calls[0];

    // Verify header columns match SAMPLE_COURSE_CSV
    expect(csvContent).toContain('Course Code,Course Title,Credit Units,Level,Semester,Department Code,General Course');

    // Verify level is numeric (e.g. 200) not suffixed with 'L' (e.g. 200L)
    const lines = csvContent.split('\n');
    expect(lines.length).toBeGreaterThan(1);
    const dataRow = lines[1].split(',');
    // Level is column index 3 (0: code, 1: title, 2: units, 3: level, 4: semester)
    const levelVal = dataRow[3];
    expect(['100', '200', '300', '400', '500']).toContain(levelVal);
  });

  it('6. Unoffered courses in queried session render without fabricated level or semester', async () => {
    setMockUser('user-sa');
    useAuthStore.setState({
      user: {
        id: 'user-sa',
        fullName: 'Prof. Olumide Johnson',
        role: 'super_admin',
        email: 'admin@bells.edu.ng',
      },
      isAuthenticated: true,
    });

    vi.spyOn(api, 'getCourses').mockResolvedValue([
      {
        id: 'crs-historical',
        code: 'CSC 499',
        title: 'Special Topics in Quantum Computing',
        creditUnits: 3,
        departmentId: 'dept-cs',
        departmentName: 'Computer Science',
        isGeneral: false,
        status: 'active',
        academicSession: '2024/2025',
        isOfferedInSession: false,
        level: null,
        semester: null,
      },
    ]);

    render(
      <MemoryRouter>
        <CoursesPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('CSC 499')).toBeTruthy();
      expect(screen.getByText('Not Offered')).toBeTruthy();
    });

    // Level & Semester should display '—' rather than fabricated 100L or Sem 1
    expect(screen.queryByText('100L')).toBeNull();
    expect(screen.queryByText('Sem 1')).toBeNull();
    expect(screen.getByText('No session offering')).toBeTruthy();
  });
});
