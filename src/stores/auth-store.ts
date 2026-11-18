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
  sessionExpiredReason: string | null;
  stepUpUntil: number | null;
  stepUpHardCapAt: number | null;

  // Actions
  login: (credentials: {
    usernameOrEmail: string;
    password: string;
    totpCode?: string;
    recoveryCode?: string;
  }) => Promise<{ success: boolean; mfaRequired?: boolean; requiresEnrollment?: boolean }>;
  logout: (reason?: string) => Promise<void>;
  checkSession: () => Promise<boolean>;
  unlock: (password: string) => Promise<boolean>;
  setIdleLocked: (locked: boolean) => void;
  clearMfaPending: () => void;
  clearSessionExpiredReason: () => void;
  setStepUpWindow: (expiresAtSeconds: number) => void;
  isStepUpActive: () => boolean;
  stepUpChallenge: {
    actionTitle: string;
    resolve: (stepUpToken: string) => void;
    reject: (err: any) => void;
  } | null;
  requestStepUp: (actionTitle?: string) => Promise<string>;
  resolveStepUp: (stepUpToken: string) => void;
  cancelStepUp: () => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isLoading: true,
  isAuthenticated: false,
  isLocked: false,
  mfaPending: null,
  sessionExpiredReason: null,
  stepUpUntil: null,
  stepUpHardCapAt: null,
  stepUpChallenge: null,

  login: async (credentials) => {
    set({ isLoading: true, mfaPending: null });
    try {
      const res = await (api as any).login(credentials);

      if (res.mfaRequired) {
        const requiresEnrollment = res.user?.requiresEnrollment !== undefined ? Boolean(res.user.requiresEnrollment) : undefined;
        set({
          mfaPending: {
            usernameOrEmail: credentials.usernameOrEmail,
            requiresEnrollment,
          },
          isLoading: false,
          isAuthenticated: false,
        });
        return { success: false, mfaRequired: true, requiresEnrollment };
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

  logout: async (reason?: string) => {
    set({ isLoading: true });
    try {
      if (typeof (api as any).logout === 'function') {
        await (api as any).logout();
      }
    } catch {
      // Best-effort logout cleanup even if network fails
    }
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.clearTokens) {
      try {
        (window as any).bcamsDesktop.auth.clearTokens();
      } catch { }
    }
    set({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      isLocked: false,
      mfaPending: null,
      stepUpUntil: null,
      stepUpHardCapAt: null,
      sessionExpiredReason: reason || null,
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
      if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.auth?.sessionUnlock) {
        await (window as any).bcamsDesktop.auth.sessionUnlock(password);
      } else if (typeof (api as any).sessionUnlock === 'function') {
        await (api as any).sessionUnlock(password);
      } else {
        await (api as any).login({
          usernameOrEmail: user.username || user.email,
          password,
        });
      }
      set({ isLocked: false });
      return true;
    } catch {
      return false;
    }
  },

  setIdleLocked: (locked: boolean) => {
    // D1 / DEC-11: Idle lock preserves tokens in safeStorage (do not clearTokens)
    set({ isLocked: locked });
  },

  clearMfaPending: () => {
    set({ mfaPending: null });
  },

  clearSessionExpiredReason: () => {
    set({ sessionExpiredReason: null });
  },

  setStepUpWindow: (expiresAtSeconds: number) => {
    const now = Math.floor(Date.now() / 1000);
    const existingCap = get().stepUpHardCapAt;
    const hardCapAt = existingCap && existingCap > now ? existingCap : now + 30 * 60;
    const stepUpUntil = Math.min(expiresAtSeconds, hardCapAt);
    set({ stepUpUntil, stepUpHardCapAt: hardCapAt });
  },

  isStepUpActive: () => {
    const { stepUpUntil, stepUpHardCapAt } = get();
    const now = Math.floor(Date.now() / 1000);
    if (!stepUpUntil || now >= stepUpUntil) return false;
    if (stepUpHardCapAt && now >= stepUpHardCapAt) return false;
    return true;
  },

  requestStepUp: (actionTitle = 'Sensitive Administrative Action') => {
    const existing = get().stepUpChallenge;
    if (existing) {
      // Re-use current pending challenge promise if multiple requests hit 403 simultaneously
      return new Promise<string>((resolve, reject) => {
        const origResolve = existing.resolve;
        const origReject = existing.reject;
        existing.resolve = (tok) => {
          origResolve(tok);
          resolve(tok);
        };
        existing.reject = (err) => {
          origReject(err);
          reject(err);
        };
      });
    }

    return new Promise<string>((resolve, reject) => {
      set({
        stepUpChallenge: {
          actionTitle,
          resolve: (token) => {
            set({ stepUpChallenge: null });
            resolve(token);
          },
          reject: (err) => {
            set({ stepUpChallenge: null });
            reject(err);
          },
        },
      });
    });
  },

  resolveStepUp: (stepUpToken: string) => {
    const challenge = get().stepUpChallenge;
    if (challenge) {
      challenge.resolve(stepUpToken);
    }
  },

  cancelStepUp: () => {
    const challenge = get().stepUpChallenge;
    if (challenge) {
      challenge.reject(new Error('Step-up authentication cancelled by user'));
    }
  },
}));
