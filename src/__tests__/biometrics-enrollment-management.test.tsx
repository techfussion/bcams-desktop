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

  it('renders Hardware Notice disclosing TemplateCacheManager software matching and macOS ARM block', async () => {
    render(
      <MemoryRouter>
        <EnrollmentPage />
      </MemoryRouter>
    );

    expect(screen.getByText('darwin-arm64')).toBeDefined();
    expect(screen.getByText('libzkfp')).toBeDefined();
    expect(screen.getByText(/TemplateCacheManager/)).toBeDefined();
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

  it('verifies explicit informed consent checkbox is rendered and required for saving biometric profile', async () => {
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
      expect(screen.getByText(/Explicit Biometric Informed Consent/i)).toBeDefined();
      expect(screen.getByRole('checkbox', { name: /Explicit Biometric Informed Consent/i })).toBeDefined();
    });

    const consentCheckbox = screen.getByRole('checkbox', { name: /Explicit Biometric Informed Consent/i });
    // Initially unchecked for new enrollment
    expect((consentCheckbox as HTMLInputElement).checked).toBe(false);

    // Click Save without consent -> saveFingerEnrollment must NOT be called
    const saveButton = screen.getByRole('button', { name: /Save Biometric Profile/i });
    fireEvent.click(saveButton);

    expect(api.saveFingerEnrollment).not.toHaveBeenCalled();

    // Now check consent
    fireEvent.click(consentCheckbox);
    expect((consentCheckbox as HTMLInputElement).checked).toBe(true);

    // Now click Save -> saveFingerEnrollment should be called with consentGiven: true
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(api.saveFingerEnrollment).toHaveBeenCalledWith(
        'per-stu-1',
        expect.objectContaining({ consentGiven: true }),
      );
    });
  });

  it('enforces informed consent before scanner capture: finger buttons are disabled and capture cannot trigger without consent', async () => {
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
      expect(screen.getByText(/Explicit Biometric Informed Consent/i)).toBeDefined();
    });

    const consentCheckbox = screen.getByRole('checkbox', { name: /Explicit Biometric Informed Consent/i });
    expect((consentCheckbox as HTMLInputElement).checked).toBe(false);

    // Verify finger capture button (Right Middle) is disabled while consent is unchecked
    const rightMiddleBtn = screen.getByTitle(/Right Middle: Not enrolled. Click to capture./i);
    expect(rightMiddleBtn).toBeDefined();
    expect((rightMiddleBtn as HTMLButtonElement).disabled).toBe(true);

    // Attempting to click finger button must NOT invoke scanner capture
    fireEvent.click(rightMiddleBtn);
    expect(startCaptureSpy).not.toHaveBeenCalled();

    // Check consent agreement
    fireEvent.click(consentCheckbox);
    expect((consentCheckbox as HTMLInputElement).checked).toBe(true);

    // Finger button is now enabled
    expect((rightMiddleBtn as HTMLButtonElement).disabled).toBe(false);

    // Clicking finger button now triggers capture
    fireEvent.click(rightMiddleBtn);
    expect(startCaptureSpy).toHaveBeenCalled();
  });
});
