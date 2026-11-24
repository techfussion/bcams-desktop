// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EnrollmentPage } from '@/pages/enrollment';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/api';
import { scannerService } from '@/services/scanner-service';

describe('Biometric Enrollment and Management Tests (Batch 4)', () => {
  const superAdminUser = {
    id: 'usr-admin-1',
    name: 'Super Administrator',
    fullName: 'Super Administrator',
    email: 'admin@institution.edu',
    role: 'super_admin' as const,
    roles: ['super_admin'],
    isSuperAdmin: true,
    departmentId: undefined,
    departmentName: undefined,
    permissions: ['all'],
  };

  const mockStudents = [
    {
      id: 'stu-1',
      personId: 'per-stu-1',
      fullName: 'Chinedu Eze',
      matricNumber: 'CSC/2022/001',
      programme: 'Computer Science',
      departmentId: 'dept-cs',
      departmentName: 'Computer Science',
      level: 300,
      biometricStatus: 'partial' as const,
      enrolledFingers: 2,
    },
    {
      id: 'stu-2',
      personId: 'per-stu-2',
      fullName: 'Amina Bello',
      matricNumber: 'CSC/2022/002',
      programme: 'Computer Science',
      departmentId: 'dept-cs',
      departmentName: 'Computer Science',
      level: 300,
      biometricStatus: 'activated' as const,
      enrolledFingers: 4,
    },
  ];

  const mockStaff = [
    {
      id: 'stf-1',
      personId: 'per-stf-1',
      fullName: 'Dr. John Doe',
      staffId: 'STF/001',
      designation: 'Senior Lecturer',
      departmentId: 'dept-cs',
      departmentName: 'Computer Science',
      isLecturer: true,
      isHOD: false,
      biometricStatus: 'not_enrolled' as const,
      enrolledFingers: 0,
    },
  ];

  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();

    useAuthStore.setState({
      user: superAdminUser,
      isAuthenticated: true,
      isLoading: false,
    });

    vi.spyOn(api, 'getStudents').mockResolvedValue(mockStudents as any);
    vi.spyOn(api, 'getStaff').mockResolvedValue(mockStaff as any);
    vi.spyOn(api, 'getPolicies').mockResolvedValue([
      { type: 'biometric_enrollment', value: 4, title: 'Biometric Enrollment Threshold', scope: 'institution' },
    ] as any);
    vi.spyOn(api, 'getFingerEnrollments').mockResolvedValue([
      { position: 'right_thumb', enrolled: true, quality: 90 },
      { position: 'right_index', enrolled: true, quality: 88 },
    ] as any);
    vi.spyOn(api, 'saveFingerEnrollment').mockResolvedValue({
      position: 'right_middle',
      enrolled: true,
      quality: 92,
    } as any);
    vi.spyOn(api, 'deletePersonBiometrics').mockResolvedValue({
      success: true,
      message: 'Purged',
      purgedCount: 2,
      biometricStatus: 'not_enrolled',
    });
    vi.spyOn(api, 'updateStudent').mockResolvedValue(mockStudents[0] as any);
    vi.spyOn(api, 'updateStaff').mockResolvedValue(mockStaff[0] as any);
  });

  afterEach(() => {
    cleanup();
  });

  it('confirms inaccurate hardware notice is removed from enrollment interface', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.queryByText('darwin-arm64')).toBeNull();
      expect(screen.queryByText('libzkfp')).toBeNull();
    });
  });

  it('renders students and staff tables with correct personnel counts', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Students/)).toBeDefined();
      expect(screen.getByText(/Staff Personnel/)).toBeDefined();
      expect(screen.getByText('Chinedu Eze')).toBeDefined();
      expect(screen.getByText('Amina Bello')).toBeDefined();
    });
  });

  it('opens interactive enrollment dialog and displays activation threshold progress', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chinedu Eze')).toBeDefined();
    });

    const manageButtons = screen.getAllByRole('button', { name: /Manage Fingers/i });
    fireEvent.click(manageButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Biometric Fingerprint Enrollment/i)).toBeDefined();
      expect(screen.getByText(/2 \/ 10 Fingers Enrolled/i)).toBeDefined();
      expect(screen.getByText(/Need at least 2 more finger/i)).toBeDefined();
    });
  });

  it('purges biometrics when Super Admin confirms deletion dialog', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chinedu Eze')).toBeDefined();
    });

    const manageButtons = screen.getAllByRole('button', { name: /Manage Fingers/i });
    fireEvent.click(manageButtons[0]);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Purge Stored Biometrics/i })).toBeDefined();
    });

    // Click purge button
    fireEvent.click(screen.getByRole('button', { name: /Purge Stored Biometrics/i }));

    // Confirmation dialog should open
    await waitFor(() => {
      expect(screen.getByText(/Purge Biometric Templates\?/i)).toBeDefined();
      expect(screen.getByText(/cryptographically zeroes all template ciphertexts/i)).toBeDefined();
    });

    // Confirm purge
    const confirmButton = screen.getByRole('button', { name: /Confirm Purge/i });
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(api.deletePersonBiometrics).toHaveBeenCalledWith('per-stu-1');
    });
  });

  it('displays dynamic activation threshold retrieved from institutional policy (e.g. threshold = 2)', async () => {
    vi.spyOn(api, 'getPolicies').mockResolvedValue([
      { type: 'biometric_enrollment', value: 2, title: 'Biometric Enrollment Threshold', scope: 'institution' },
    ] as any);

    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('2 fingers')).toBeDefined();
      expect(screen.getByText(/Authoritative Institutional Activation Threshold:/i)).toBeDefined();
    });

    const manageButtons = screen.getAllByRole('button', { name: /Manage Fingers/i });
    fireEvent.click(manageButtons[0]);

    await waitFor(() => {
      // With threshold=2 and student having 2 enrolled fingers, it should show Activated (≥2 Min Threshold)
      expect(screen.getByText(/Activated \(≥2 Min Threshold\)/i)).toBeDefined();
    });
  });

  it('confirms consent banner and blocking checkbox are absent from enrollment modal', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chinedu Eze')).toBeDefined();
    });

    const manageButtons = screen.getAllByRole('button', { name: /Manage Fingers/i });
    fireEvent.click(manageButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Biometric Fingerprint Enrollment/i)).toBeDefined();
    });

    // Confirms consent banner was deliberately removed
    expect(screen.queryByText(/Informed Consent/i)).toBeNull();

    // Confirms no blocking checkbox is rendered
    expect(screen.queryByRole('checkbox')).toBeNull();

    // Verify finger capture button is enabled and ready without prior checkbox requirement
    const rightMiddleBtn = screen.getByTitle(/Right Middle: Not enrolled. Click to capture./i);
    expect(rightMiddleBtn).toBeDefined();
    expect((rightMiddleBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('enforces enrollment-based consent: finger capture triggers directly on user selection and saves profile', async () => {
    const startCaptureSpy = vi.spyOn(scannerService, 'startCapture');

    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Chinedu Eze')).toBeDefined();
    });

    const manageButtons = screen.getAllByRole('button', { name: /Manage Fingers/i });
    fireEvent.click(manageButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Biometric Fingerprint Enrollment/i)).toBeDefined();
    });

    // Verify finger capture button (Right Middle) is immediately clickable
    const rightMiddleBtn = screen.getByTitle(/Right Middle: Not enrolled. Click to capture./i);
    expect(rightMiddleBtn).toBeDefined();
    expect((rightMiddleBtn as HTMLButtonElement).disabled).toBe(false);

    // Clicking finger button directly triggers scanner capture
    fireEvent.click(rightMiddleBtn);
    expect(startCaptureSpy).toHaveBeenCalled();

    // Click Save Biometric Profile
    const saveButton = screen.getByRole('button', { name: /Save Biometric Profile/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(api.saveFingerEnrollment).toHaveBeenCalledWith(
        'per-stu-1',
        expect.objectContaining({ consentGiven: true }),
      );
    });
  });
});
