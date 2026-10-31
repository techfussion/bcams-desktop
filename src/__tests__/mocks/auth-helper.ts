/**
 * BCAMS Test Doubles — Auth State Helper
 *
 * Exclusively used in test environments to establish authenticated user context.
 * Never bundled into production distribution.
 */

import { useAuthStore } from '@/stores/auth-store';
import type { User } from '@/types';

export const TEST_USERS: Record<string, User> = {
  'user-sa': {
    id: 'user-sa',
    email: 'admin@institution.edu.ng',
    fullName: 'Dr. Adebayo Ogundimu',
    role: 'super_admin',
    isHOD: false,
    isLecturer: false,
  },
  'user-hod': {
    id: 'user-hod',
    email: 'hod.cs@institution.edu.ng',
    fullName: 'Prof. Chidinma Okafor',
    role: 'hod',
    departmentId: 'dept-cs',
    departmentName: 'Computer Science',
    isHOD: true,
    isLecturer: true,
  },
  'user-stu-capturer': {
    id: 'user-stu-capturer',
    email: 'capturer@student.institution.edu.ng',
    fullName: 'David Adeleke',
    role: 'student',
    captureCapability: 'session_capture',
    matricNumber: 'CS/2022/042',
    departmentId: 'dept-cs',
  },
  'user-lec': {
    id: 'user-lec',
    email: 'lecturer@institution.edu.ng',
    fullName: 'Dr. Emeka Nnamani',
    role: 'lecturer',
    departmentId: 'dept-cs',
    isLecturer: true,
  },
};

export function setTestAuthUser(userId: string): void {
  const user = TEST_USERS[userId] || {
    id: userId,
    email: `${userId}@institution.edu.ng`,
    fullName: userId,
    role: 'staff',
  };

  useAuthStore.setState({
    user,
    isAuthenticated: true,
    isLoading: false,
    isLocked: false,
    mfaPending: null,
  });
}

