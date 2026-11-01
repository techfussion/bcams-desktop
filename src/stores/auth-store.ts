/**
 * BCAMS Desktop — Authentication Store (C2.4 / L7 / L8)
 *
 * Manages client user state, session validation, MFA challenges,
 * and idle-lock security boundaries.
 * Tokens are managed strictly via the main process (never localStorage).
 */

import { create } from 'zustand';
import type { User } from '@/types';
import { api } from '@/api';

interface MfaChallenge {
  usernameOrEmail: string;
  requiresEnrollment?: boolean;
}

interface AuthState {
  user: User | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  isLocked: boolean;
  mfaPending: MfaChallenge | null;

  // Actions
  login: (credentials: {
    usernameOrEmail: string;
    password: string;
    totpCode?: string;
    recoveryCode?: string;
  }) => Promise<{ success: boolean; mfaRequired?: boolean }>;
  logout: () => Promise<void>;
  checkSession: () => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  setIdleLocked: (locked: boolean) => void;
  clearMfaPending: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  isLocked: false,
  mfaPending: null,

  login: async (credentials) => {
    set({ isLoading: true, mfaPending: null });
    try {
      const res = await (api as any).login(credentials);

      if (res.mfaRequired) {
        set({
          mfaPending: {
            usernameOrEmail: credentials.usernameOrEmail,
            requiresEnrollment: res.user?.requiresEnrollment,
          },
          isLoading: false,
          isAuthenticated: false,
        });
        return { success: false, mfaRequired: true };
      }

      // Fetch official user profile
      const user = await api.getCurrentUser();
      set({
        user,
        isAuthenticated: true,
        isLoading: false,
        isLocked: false,
        mfaPending: null,
      });
      return { success: true, mfaRequired: false };
    } catch (err) {
      set({
        user: null,
        isAuthenticated: false,
        isLoading: false,
      });
      throw err;
    }
  },

  logout: async () => {
    set({ isLoading: true });
    try {
      if (typeof (api as any).logout === 'function') {
        await (api as any).logout();
      }
    } catch {
      // Best-effort logout cleanup even if network fails
    }
    set({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
    });
  },

  checkSession: async () => {
    try {
      let hasSession = false;
      const isElectronAuth =
        typeof window !== 'undefined' &&
        typeof (window as any).bcamsDesktop?.auth?.hasSession === 'function';

      if (isElectronAuth) {
        hasSession = await (window as any).bcamsDesktop.auth.hasSession();
      } else {
        // In browser / test environments without preload bridge, preserve existing in-memory session
        hasSession = get().isAuthenticated && get().user !== null;
      }

      if (!hasSession) {
        set({ user: null, isAuthenticated: false, isLoading: false });
        return false;
      }

      const user = await api.getCurrentUser();
      set({ user, isAuthenticated: true, isLoading: false });
      return true;
    } catch {
      if (get().isAuthenticated && get().user !== null) {
        set({ isLoading: false });
        return true;
      }
      set({ user: null, isAuthenticated: false, isLoading: false });
      return false;
    }
  },

  unlock: async (password: string) => {
    const { user } = get();
    if (!user) return false;
    try {
      // Re-verify password via login endpoint or offline verifier
      await (api as any).login({
        usernameOrEmail: user.username || user.email,
        password,
      });
      set({ isLocked: false });
      return true;
    } catch {
      return false;
    }
  },

  setIdleLocked: (locked: boolean) => {
    if (locked) {
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.clearTokens) {
        (window as any).bcamsDesktop.auth.clearTokens();
      }
    }
    set({ isLocked: locked });
  },

  clearMfaPending: () => {
    set({ mfaPending: null });
  },
}));
