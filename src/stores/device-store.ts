/**
 * BCAMS Desktop — Device Identity & Mode Store (C2.5 / Locked Decisions L3, L4)
 *
 * Manages client device state, enrollment status, server-confirmed mode,
 * heartbeat status, update alerts, and suspension flags.
 */

import { create } from 'zustand';

export type DeviceLifecycleStatus = 'UNENROLLED' | 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type DeviceRole = 'WORKSTATION' | 'GATE_TERMINAL';

export interface DeviceState {
  isEnrolled: boolean;
  status: DeviceLifecycleStatus;
  deviceRole: DeviceRole | null;
  deviceId: string | null;
  humanDeviceId: string | null;
  publicKeyFingerprint: string | null;
  scannerSerial: string | null;
  assignedLocation: string | null;
  updateRequired: boolean;
  minVersion: string | null;
  appVersion: string;
  isLoading: boolean;
  error: string | null;

  fetchStatus: () => Promise<void>;
  enroll: (enrollmentCode: string, scannerSerial?: string) => Promise<boolean>;
  pollStatus: () => Promise<void>;
  wipe: () => Promise<void>;
  clearError: () => void;
}

export const useDeviceStore = create<DeviceState>((set, get) => ({
  isEnrolled: true, // Default to true in non-Electron test environments
  status: 'ACTIVE',
  deviceRole: 'WORKSTATION',
  deviceId: null,
  humanDeviceId: null,
  publicKeyFingerprint: null,
  scannerSerial: null,
  assignedLocation: null,
  updateRequired: false,
  minVersion: null,
  appVersion: '1.0.0',
  isLoading: false,
  error: null,

  fetchStatus: async () => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.getStatus) {
      try {
        set({ isLoading: true, error: null });
        const state = await (window as any).bcamsDesktop.device.getStatus();
        set({
          isEnrolled: state.isEnrolled,
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
          isLoading: false,
        });
      } catch (err) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Failed to fetch device status',
        });
      }
    }
  },

  enroll: async (enrollmentCode: string, scannerSerial?: string) => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.enroll) {
      try {
        set({ isLoading: true, error: null });
        const state = await (window as any).bcamsDesktop.device.enroll(enrollmentCode, scannerSerial);
        set({
          isEnrolled: state.isEnrolled,
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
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
          status: state.status,
          deviceRole: state.deviceRole,
          deviceId: state.deviceId,
          humanDeviceId: state.humanDeviceId,
          publicKeyFingerprint: state.publicKeyFingerprint,
          scannerSerial: state.scannerSerial,
          assignedLocation: state.assignedLocation,
          updateRequired: state.updateRequired,
          minVersion: state.minVersion,
          appVersion: state.appVersion,
        });
      } catch (err) {
        // Polling failure is non-fatal; will retry next interval
      }
    }
  },

  wipe: async () => {
    if (typeof window !== 'undefined' && (window as any).bcamsDesktop?.device?.wipe) {
      try {
        set({ isLoading: true });
        const state = await (window as any).bcamsDesktop.device.wipe();
        set({
          isEnrolled: false,
          status: 'UNENROLLED',
          deviceRole: null,
          deviceId: null,
          humanDeviceId: null,
          publicKeyFingerprint: null,
          scannerSerial: null,
          assignedLocation: null,
          isLoading: false,
        });
      } catch (err) {
        set({
          isLoading: false,
          error: err instanceof Error ? err.message : 'Wipe failed',
        });
      }
    }
  },

  clearError: () => set({ error: null }),
}));
