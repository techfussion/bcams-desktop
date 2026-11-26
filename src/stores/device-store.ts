/**
 * BCAMS Desktop — Device Identity & Mode Store (C2.5 / Locked Decisions L3, L4)
 *
 * Manages client device state, enrollment status, server-confirmed mode,
 * heartbeat status, update alerts, registration recovery, and local DB reset.
 */

import { create } from 'zustand';

export type DeviceLifecycleStatus = 'UNENROLLED' | 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED' | 'DATABASE_LOCKED';
export type DeviceRole = 'WORKSTATION' | 'GATE_TERMINAL' | 'MOBILE_CAPTURE';

export interface RegistrationIssue {
  code: string;
  message: string;
}

export interface DeviceState {
  isEnrolled: boolean;
  hasFetchedStatus: boolean;
  status: DeviceLifecycleStatus;
  deviceRole: DeviceRole | null;
  deviceId: string | null;
  humanDeviceId: string | null;
  deviceName?: string | null;
  publicKeyFingerprint: string | null;
  scannerSerial: string | null;
  assignedLocation: string | null;
  updateRequired: boolean;
  minVersion: string | null;
  appVersion: string;
  registrationIssue: RegistrationIssue | null;
  isLoading: boolean;
  error: string | null;

  fetchStatus: () => Promise<DeviceLifecycleStatus>;
  enroll: (enrollmentCode: string, scannerSerial?: string) => Promise<boolean>;
  pollStatus: () => Promise<void>;
  resetRegistration: () => Promise<boolean>;
  wipeAndResetDatabase: (confirmation: string) => Promise<{ success: boolean; redirectTo?: string }>;
  wipe: () => Promise<void>;
  clearError: () => void;
}

export const useDeviceStore = create<DeviceState>((set, get) => ({
  isEnrolled: true, // Default to true in non-Electron test environments
  hasFetchedStatus: false,
  status: 'ACTIVE',
  deviceRole: 'WORKSTATION',
  deviceId: null,
  humanDeviceId: null,
  deviceName: null,
  publicKeyFingerprint: null,
  scannerSerial: null,
  assignedLocation: null,
  updateRequired: false,
  minVersion: null,
  appVersion: '1.0.0',
  registrationIssue: null,
  isLoading: false,
  error: null,

  fetchStatus: async () => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.getStatus) {
      try {
        set({ isLoading: true, error: null });
        const state = await (window as any).bcamsDesktop.device.getStatus();
        set({
          isEnrolled: state.isEnrolled,
          hasFetchedStatus: true,
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          deviceName: state.deviceName ?? null,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
          registrationIssue: state.registrationIssue || null,
          error: state.error || null,
          isLoading: false,
        });
        return state.status as DeviceLifecycleStatus;
      } catch (err) {
        set({
          hasFetchedStatus: true,
          isLoading: false,
          error: err instanceof Error ? err.message : 'Failed to fetch device status',
        });
        return get().status;
      }
    }
    set({ hasFetchedStatus: true });
    return get().status;
  },

  enroll: async (enrollmentCode: string, scannerSerial?: string) => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.enroll) {
      try {
        set({ isLoading: true, error: null });
        const state = await (window as any).bcamsDesktop.device.enroll(enrollmentCode, scannerSerial);
        set({
          isEnrolled: state.isEnrolled,
          hasFetchedStatus: true,
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          deviceName: state.deviceName ?? null,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
          registrationIssue: state.registrationIssue || null,
          isLoading: false,
        });
        return true;
      } catch (err) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Device enrollment failed',
        });
        return false;
      }
    }
    return false;
  },

  pollStatus: async () => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.pollStatus) {
      try {
        const state = await (window as any).bcamsDesktop.device.pollStatus();
        set({
          isEnrolled: state.isEnrolled,
          hasFetchedStatus: true,
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          deviceName: state.deviceName ?? null,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
          registrationIssue: state.registrationIssue || null,
        });
      } catch {
        // Polling failure is non-fatal; will retry next interval
      }
    }
  },

  resetRegistration: async () => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.resetRegistration) {
      try {
        set({ isLoading: true, error: null });
        const state = await (window as any).bcamsDesktop.device.resetRegistration();
        set({
          isEnrolled: Boolean(state?.isEnrolled),
          hasFetchedStatus: true,
          status: state?.status || 'UNENROLLED',
          deviceRole: state?.deviceRole || null,
          deviceId: state?.deviceId || null,
          humanDeviceId: state?.humanDeviceId || null,
          deviceName: state?.deviceName || null,
          publicKeyFingerprint: state?.publicKeyFingerprint || null,
          scannerSerial: state?.scannerSerial || null,
          assignedLocation: state?.assignedLocation || null,
          registrationIssue: null,
          error: null,
          isLoading: false,
        });
        return true;
      } catch (err) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Failed to reset device registration',
        });
        return false;
      }
    }
    return false;
  },

  wipeAndResetDatabase: async (confirmation: string) => {
    if (confirmation !== 'RESET DATABASE') {
      const msg = 'Type RESET DATABASE exactly to confirm wiping local encrypted data.';
      set({ error: msg });
      throw new Error(msg);
    }
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.db?.wipeAndReset) {
      set({ isLoading: true, error: null });
      try {
        const res = await (window as any).bcamsDesktop.db.wipeAndReset(confirmation);
        set({
          isEnrolled: false,
          hasFetchedStatus: true,
          status: 'UNENROLLED',
          deviceRole: null,
          deviceId: null,
          humanDeviceId: null,
          deviceName: null,
          publicKeyFingerprint: null,
          scannerSerial: null,
          assignedLocation: null,
          registrationIssue: null,
          error: null,
          isLoading: false,
        });
        return res || { success: true, redirectTo: '/device/enrollment' };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to wipe local database';
        set({ isLoading: false, error: msg });
        throw err;
      }
    }
    throw new Error('Database reset IPC is unavailable outside BCAMS Desktop Electron runtime.');
  },

  wipe: async () => {
    throw new Error('Renderer-initiated device wipe is prohibited; device wipe is executed only by main process on verified server revocation');
  },

  clearError: () => set({ error: null }),
}));
