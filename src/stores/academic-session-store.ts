/**
 * BCAMS Desktop — Academic Session Store
 *
 * Centralized state for academic sessions. Authoritative source of truth
 * is the backend's `AcademicSession.isCurrent` flag.
 */

import { create } from 'zustand';
import type { AcademicSession } from '@/types/domain';
import { api } from '@/api';

interface AcademicSessionState {
  sessions: AcademicSession[];
  activeSession: AcademicSession | null;
  activeSessionName: string;
  isLoading: boolean;
  error: string | null;
  fetchSessions: (force?: boolean) => Promise<AcademicSession[]>;
}

export const useAcademicSessionStore = create<AcademicSessionState>((set, get) => ({
  sessions: [],
  activeSession: null,
  activeSessionName: '',
  isLoading: false,
  error: null,
  fetchSessions: async (force = false) => {
    if (!force && get().sessions.length > 0) {
      return get().sessions;
    }
    set({ isLoading: true, error: null });
    try {
      const data = await api.getAcademicSessions();
      const list = Array.isArray(data) ? data : [];
      const active = list.find((s) => Boolean(s.isCurrent)) || null;
      set({
        sessions: list,
        activeSession: active,
        activeSessionName: active?.name || '',
        isLoading: false,
        error: null,
      });
      return list;
    } catch (err: any) {
      console.error('Failed to fetch academic sessions:', err);
      set({
        isLoading: false,
        error: err.message || 'Failed to fetch academic sessions',
      });
      return [];
    }
  },
}));

