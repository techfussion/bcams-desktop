/**
 * Dual Clock Estimators & Integrity Evaluation
 * 
 * Implements C1.6 dual-estimator model (Section 4):
 * 1. Sync-time estimate (T_sync)
 * 2. Anchor cross-check estimate (T_anchor)
 * 3. Monotonic consistency check (Check a)
 * 4. Wall-clock drift check (Check b)
 */
import type { TimeAnchor } from './anchor.js';

export const DEFAULT_DRIFT_THRESHOLD_MS = 5 * 60 * 1000; // 300 seconds (5 minutes per O5)

export type ClockIntegrityStatus = 'VERIFIED' | 'SUSPICIOUS' | 'UNVERIFIED';

export interface ClockEvaluationResult {
  integrityStatus: ClockIntegrityStatus;
  reconstructedTimeMs: number;
  reconstructedTimeIso: string;
  anchorEstimateMs?: number;
  deltaEstimatesMs?: number;
  deltaWallClockMs: number;
  flags: string[];
}

export interface ClockEvaluationParams {
  eventClaimedTimeIso: string;
  eventMonotonicMs: number;
  eventBootId: string;
  syncReceiveTimeMs: number;
  syncDeviceMonotonicMs: number;
  syncBootId: string;
  activeAnchor?: TimeAnchor | null;
  driftThresholdMs?: number;
}

/**
 * Evaluates event time integrity using monotonic offsets and calibration anchors.
 */
export function evaluateEventTime(params: ClockEvaluationParams): ClockEvaluationResult {
  const threshold = params.driftThresholdMs ?? DEFAULT_DRIFT_THRESHOLD_MS;
  const claimedTimeMs = new Date(params.eventClaimedTimeIso).getTime();
  const flags: string[] = [];

  // 1. Boot ID Consistency Check
  const sameBootSession = params.eventBootId === params.syncBootId;

  // 2. Compute T_sync (Sync-Time Estimate)
  // T_sync = T_receive - (monotonic_sync - monotonic_event)
  const monotonicDeltaToSync = params.syncDeviceMonotonicMs - params.eventMonotonicMs;
  const reconstructedTimeMs = sameBootSession
    ? params.syncReceiveTimeMs - monotonicDeltaToSync
    : claimedTimeMs; // Fall back to claimed time if boot ID changed without anchor
  const reconstructedTimeIso = new Date(reconstructedTimeMs).toISOString();

  // 3. Wall-Clock Drift Check: Delta_wallClock = |T_claimed - T_reconstructed|
  const deltaWallClockMs = Math.abs(claimedTimeMs - reconstructedTimeMs);
  if (deltaWallClockMs > threshold) {
    flags.push('WALL_CLOCK_DRIFT_EXCEEDED');
  }

  // 4. Anchor Cross-Check (if anchor exists and boot ID matches anchor)
  let anchorEstimateMs: number | undefined;
  let deltaEstimatesMs: number | undefined;

  if (params.activeAnchor && params.activeAnchor.deviceBootId === params.eventBootId) {
    // T_anchor = T_anchor.serverTime + (monotonic_event - monotonic_anchor)
    const monotonicDeltaToAnchor = params.eventMonotonicMs - params.activeAnchor.deviceMonotonicMs;
    anchorEstimateMs = params.activeAnchor.serverTimeMs + monotonicDeltaToAnchor;

    deltaEstimatesMs = Math.abs(reconstructedTimeMs - anchorEstimateMs);
    if (sameBootSession && deltaEstimatesMs > threshold) {
      flags.push('CLOCK_ESTIMATE_DISAGREEMENT');
    }
  } else if (!sameBootSession) {
    flags.push('BOOT_ID_MISMATCH_NO_ANCHOR');
  }

  // Determine integrity status
  let integrityStatus: ClockIntegrityStatus = 'VERIFIED';
  if (!sameBootSession && !params.activeAnchor) {
    integrityStatus = 'UNVERIFIED';
  } else if (flags.length > 0) {
    integrityStatus = 'SUSPICIOUS';
  }

  return {
    integrityStatus,
    reconstructedTimeMs,
    reconstructedTimeIso,
    anchorEstimateMs,
    deltaEstimatesMs,
    deltaWallClockMs,
    flags,
  };
}

