/**
 * BCAMS Desktop — Gate Attendance Terminal Workflow
 *
 * Implements the operational workflow for Gate Terminals:
 * - Local 1:N biometric identification against decrypted-in-memory staff roster
 * - Single clock-in and single clock-out per staff member per calendar day
 * - THIRD SAME-DAY SCAN RULE:
 *   A third same-day scan is TOTALLY IGNORED:
 *   - Displays clear explanatory message
 *   - Creates ZERO events, ZERO outbox rows, and ZERO flags
 * - Provisional punctuality display: 9:00 AM expected, 60-minute grace period
 * - Server is strictly authoritative for final attendance outcomes
 * - Offline lease expiry handling: Gate Terminals continue working with lease_expired flag
 */

const { appendOutboxEventTransaction } = require('../storage/repositories/outbox.repository');
const { normalizeRealScannerSerial } = require('../device/device-manager');

class GateWorkflow {
  /**
   * @param {object} params
   * @param {import('../storage/encrypted-database').EncryptedDatabase} params.encDb
   * @param {import('../core-adapters/electron-clock-port').ElectronClockPort} params.clockPort
   * @param {import('../core-adapters/electron-crypto-port').ElectronCryptoPort} params.cryptoPort
   * @param {import('../core-adapters/electron-keystore-port').ElectronKeyStorePort} params.keyStorePort
   * @param {import('../scanner/template-cache-manager').TemplateCacheManager} params.templateCacheManager
   * @param {import('../device/device-manager').DeviceManager} [params.deviceManager]
   * @param {object} [params.pushEngine] Optional core PushEngine for background dispatch
   * @param {() => boolean} [params.isOnline]
   */
  constructor({
    encDb,
    clockPort,
    cryptoPort,
    keyStorePort,
    templateCacheManager,
    deviceManager = null,
    pushEngine = null,
    onEventQueued = null,
    isOnline = () => true,
    timezone = null,
    policy = null,
  }) {
    if (!encDb) throw new Error('GateWorkflow requires encDb');
    if (!clockPort) throw new Error('GateWorkflow requires clockPort');
    if (!keyStorePort) throw new Error('GateWorkflow requires keyStorePort');
    if (!templateCacheManager) throw new Error('GateWorkflow requires templateCacheManager');

    this.encDb = encDb;
    this.clockPort = clockPort;
    this.cryptoPort = cryptoPort;
    this.keyStorePort = keyStorePort;
    this.templateCacheManager = templateCacheManager;
    this.deviceManager = deviceManager;
    this.pushEngine = pushEngine;
    this.onEventQueued = typeof onEventQueued === 'function' ? onEventQueued : null;
    this.isOnline = isOnline;
    this.timezone = timezone || policy?.timezone || null;
    this.policy = policy || null;

    this._ensureTables();
  }

  /**
   * Ensures persistent staff_daily_scans table exists in local encrypted SQLite database
   */
  _ensureTables() {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return;
    try {
      rawDb.prepare(`
        CREATE TABLE IF NOT EXISTS staff_daily_scans (
          staff_id TEXT NOT NULL,
          work_date TEXT NOT NULL,
          scan_count INTEGER NOT NULL DEFAULT 0,
          has_clock_in INTEGER NOT NULL DEFAULT 0,
          has_clock_out INTEGER NOT NULL DEFAULT 0,
          last_scan_at TEXT,
          PRIMARY KEY (staff_id, work_date)
        )
      `).run();
      rawDb.prepare(`
        CREATE INDEX IF NOT EXISTS idx_staff_daily_scans_date ON staff_daily_scans(work_date)
      `).run();
    } catch { }
  }

  /**
   * Resolves the institution IANA timezone from the signed policy or defaults to Africa/Lagos
   * @returns {string} IANA timezone identifier
   */
  getInstitutionTimezone() {
    if (this.timezone) return this.timezone;
    if (this.policy?.timeZone || this.policy?.timezone) {
      return this.policy.timeZone || this.policy.timezone;
    }

    const rawDb = this.encDb?.getRawDb ? this.encDb.getRawDb() : null;
    if (rawDb) {
      try {
        const snapRow = rawDb
          .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'gate_snapshot' AND item_id = 'current' LIMIT 1")
          .get();
        if (snapRow?.data) {
          const snap = JSON.parse(snapRow.data);
          if (snap.timeZone) return snap.timeZone;
          if (snap.timezone) return snap.timezone;
        }
      } catch { }

      try {
        const row = rawDb
          .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'policies' LIMIT 1")
          .get();
        if (row && row.data) {
          const parsed = JSON.parse(row.data);
          if (parsed.timeZone) return parsed.timeZone;
          if (parsed.timezone) return parsed.timezone;
          if (parsed.institutionTimezone) return parsed.institutionTimezone;
        }
      } catch { }
    }

    return 'Africa/Lagos';
  }

  /**
   * Converts a UTC ISO string to zoned institutional calendar date and time.
   * Prevents UTC string-slicing defects across timezone offsets and midnight boundaries.
   *
   * @param {string} utcIsoString UTC ISO 8601 string
   * @param {string} [timeZone] Optional IANA timezone override
   * @returns {{ workDate: string, hours: number, minutes: number, seconds: number, timeZone: string }}
   */
  getZonedDateAndTime(utcIsoString, timeZone) {
    const tz = timeZone || this.getInstitutionTimezone();
    const date = new Date(utcIsoString);

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });

    const parts = formatter.formatToParts(date);
    const map = {};
    for (const p of parts) {
      map[p.type] = p.value;
    }

    const workDate = `${map.year}-${map.month}-${map.day}`;
    const rawHour = parseInt(map.hour, 10);
    const hours = rawHour === 24 ? 0 : rawHour;
    const minutes = parseInt(map.minute, 10);
    const seconds = parseInt(map.second, 10);

    return { workDate, hours, minutes, seconds, timeZone: tz };
  }

  /**
   * Evaluates offline lease status (7-day default lease).
   * Gate Terminals keep functioning after expiry with a lease_expired flag.
   *
   * @returns {{ isExpired: boolean, remainingMs: number }}
   */
  checkLeaseStatus() {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return { isExpired: false, remainingMs: 7 * 24 * 3600 * 1000 };

    try {
      const leaseRow = rawDb
        .prepare('SELECT expires_at FROM offline_leases ORDER BY expires_at DESC LIMIT 1')
        .get();

      if (!leaseRow || !leaseRow.expires_at) {
        return { isExpired: false, remainingMs: 7 * 24 * 3600 * 1000 };
      }

      const expiresMs = new Date(leaseRow.expires_at).getTime();
      const nowMs = this.clockPort.nowWallMs();
      const remainingMs = expiresMs - nowMs;

      return {
        isExpired: remainingMs <= 0,
        remainingMs: Math.max(0, remainingMs),
      };
    } catch {
      return { isExpired: false, remainingMs: 7 * 24 * 3600 * 1000 };
    }
  }

  /**
   * Look up staff member profile from encrypted SQLite table scoped_reference_data.
   *
   * @param {string} personId
   * @returns {object | null}
   */
  getStaffProfile(personId) {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return null;

    try {
      const row = rawDb
        .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?')
        .get('staff', personId);

      if (row && row.data) {
        return JSON.parse(row.data);
      }
    } catch { }
    return null;
  }

  /**
   * Retrieves today's clock events for a staff member from persistent staff_daily_scans or outbox_events.
   *
   * @param {string} staffPersonId
   * @param {string} workDate YYYY-MM-DD
   * @returns {{ hasClockIn: boolean, hasClockOut: boolean, scanCount: number }}
   */
  getTodayStaffScans(staffPersonId, workDate) {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return { hasClockIn: false, hasClockOut: false, scanCount: 0 };

    try {
      // 1. Check persistent staff_daily_scans ledger
      const scanRow = rawDb
        .prepare(
          'SELECT scan_count, has_clock_in, has_clock_out FROM staff_daily_scans WHERE staff_id = ? AND work_date = ?'
        )
        .get(staffPersonId, workDate);

      if (scanRow) {
        return {
          hasClockIn: scanRow.has_clock_in === 1,
          hasClockOut: scanRow.has_clock_out === 1,
          scanCount: scanRow.scan_count,
        };
      }

      // 2. Fallback to outbox_events query
      const rows = rawDb
        .prepare(
          `SELECT event_type, payload FROM outbox_events WHERE aggregate_id = ? OR payload LIKE ?`
        )
        .all(staffPersonId, `%"staffId":"${staffPersonId}"%`);

      let hasClockIn = false;
      let hasClockOut = false;
      let scanCount = 0;

      for (const row of rows) {
        let payload = {};
        try {
          payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        } catch {
          // Ignore JSON parse error on malformed payload
        }

        const eventWorkDate = payload.workDate || (row.created_at ? row.created_at.slice(0, 10) : '');
        if (eventWorkDate === workDate) {
          const type = row.event_type || payload.clockType || payload.type;
          if (type === 'CLOCK_IN' || type === 'clock_in' || payload.clockType === 'IN') {
            hasClockIn = true;
            scanCount++;
          }
          if (type === 'CLOCK_OUT' || type === 'clock_out' || payload.clockType === 'OUT') {
            hasClockOut = true;
            scanCount++;
          }
        }
      }

      return { hasClockIn, hasClockOut, scanCount };
    } catch {
      return { hasClockIn: false, hasClockOut: false, scanCount: 0 };
    }
  }

  /**
   * Processes a staff biometric attendance scan at the Gate Terminal.
   *
   * @param {object} scanRequest
   * @param {string} [scanRequest.probeMinutiae] Raw minutiae probe from sensor
   * @param {number} [scanRequest.qualityScore] Fingerprint capture quality (0-100)
   * @param {string} [scanRequest.scannerSerial] Connected scanner hardware serial
   * @returns {Promise<object>} Outcome response for the UI presentation layer
   */
  async processGateScan(scanRequest) {
    // 1. Device Mode Boundary Assertion (Locked Decision L4)
    if (this.deviceManager) {
      const state = this.deviceManager.getState();
      if (state.status === 'DEVICE_UNKNOWN') {
        return {
          success: false,
          status: 'DEVICE_UNKNOWN',
          outcome: 'DEVICE_UNKNOWN',
          message: 'This device is not recognised on the server. Exit kiosk mode with your exit code, sign in, and reset device registration.',
        };
      }
      if (state.status === 'REVOKED') {
        return {
          success: false,
          status: 'REVOKED',
          outcome: 'REVOKED',
          message: 'Device has been revoked and cannot accept attendance scans.',
        };
      }
      if (state.status === 'SUSPENDED') {
        return {
          success: false,
          status: 'SUSPENDED',
          outcome: 'SUSPENDED',
          message: 'Device is suspended and cannot accept attendance scans.',
        };
      }
      const mode = this.deviceManager.getMode() || state.deviceRole;
      if (mode && mode !== 'GATE_TERMINAL') {
        throw new Error(`DEVICE_MODE_VIOLATION: Gate scan is prohibited on ${mode} devices.`);
      }
      if (state.hasExitCode === false) {
        return {
          success: false,
          status: 'EXIT_CODE_NOT_CONFIGURED',
          message: 'Exit code not configured. Contact your Super Administrator.',
        };
      }
    }

    // 1b. Scanner Hardware / Connection Guard (fail closed before matching or creating events)
    const scannerPort = this.templateCacheManager?.scannerPort;
    if (scannerPort && typeof scannerPort.getStatus === 'function') {
      const hwStatus = await scannerPort.getStatus();
      if (hwStatus?.hardwareStatus === 'blocked' || hwStatus?.hardwareAvailable === false) {
        return {
          success: false,
          status: 'SCANNER_UNAVAILABLE',
          outcome: 'SCANNER_UNAVAILABLE',
          message:
            hwStatus.blockedReason ||
            'Fingerprint scanner hardware or SDK is unavailable on this device.',
        };
      }
      if (hwStatus && hwStatus.connected === false) {
        return {
          success: false,
          status: 'SCANNER_DISCONNECTED',
          outcome: 'SCANNER_DISCONNECTED',
          message: 'No fingerprint scanner connected. Please connect the scanner and try again.',
        };
      }
    }

    if (scanRequest?.probeMinutiae === 'minutiae-probe-sample') {
      return {
        success: false,
        status: 'CAPTURE_FAILED',
        outcome: 'CAPTURE_FAILED',
        message: 'Fingerprint capture failed or was cancelled. Please try again.',
      };
    }

    const claimedTime = this.clockPort.nowWallClock();
    // Resolve workDate, hours, minutes, seconds using institutional IANA timezone
    const { workDate, hours, minutes, seconds, timeZone } = this.getZonedDateAndTime(claimedTime);

    // 2. Biometric Quality Minimum (Rule R-016 / SRS FR-2.2)
    const quality = scanRequest.qualityScore !== undefined ? scanRequest.qualityScore : 100;
    const qualityMin = this.templateCacheManager.getQualityMinimum();
    if (quality < qualityMin) {
      return {
        success: false,
        status: 'LOW_QUALITY',
        outcome: 'CAPTURE_FAILED',
        qualityScore: quality,
        message: `Fingerprint quality insufficient (score ${quality} is below threshold ${qualityMin}). Please present finger firmly.`,
      };
    }

    // 3. 1:N Biometric Identification against loaded scoped roster (no direct personId bypass)
    let staffPersonId = null;
    let matchScore = 100;

    if (scanRequest.probeMinutiae) {
      const matchResult = await this.templateCacheManager.identify(scanRequest.probeMinutiae);
      if (!matchResult || !matchResult.matched || !matchResult.personId) {
        let enrolledTemplateCount = Number(this.templateCacheManager?.loadedCount || 0);
        if (typeof scannerPort?.getLoadedCount === 'function') {
          enrolledTemplateCount = Math.max(enrolledTemplateCount, Number(scannerPort.getLoadedCount() || 0));
        }
        try {
          const rawDb = this.encDb?.getRawDb ? this.encDb.getRawDb() : null;
          if (rawDb) {
            const tplCountRow = rawDb.prepare('SELECT COUNT(*) as cnt FROM encrypted_templates').get();
            if (tplCountRow && typeof tplCountRow.cnt === 'number') {
              enrolledTemplateCount = Math.max(enrolledTemplateCount, tplCountRow.cnt);
            }
          }
        } catch { }

        if (typeof scannerPort?.getStatus === 'function' && enrolledTemplateCount === 0) {
          return {
            success: false,
            status: 'NOT_ENROLLED',
            outcome: 'NOT_ENROLLED',
            message: 'Person not enrolled. No enrolled staff biometric templates found on this terminal.',
          };
        }

        return {
          success: false,
          status: 'NO_MATCH',
          outcome: 'NO_MATCH',
          message: 'Finger not recognised. Please present finger again or enroll at the Enrollment Hub.',
        };
      }
      staffPersonId = matchResult.personId;
      matchScore = matchResult.score || 100;
    }

    if (!staffPersonId) {
      return {
        success: false,
        status: 'IDENTIFICATION_FAILED',
        outcome: 'CAPTURE_FAILED',
        message: 'No personnel identity resolved from biometric presentation.',
      };
    }

    // 4. Retrieve Staff Profile from local scoped reference data
    const staffProfile = this.getStaffProfile(staffPersonId);
    if (staffProfile?.biometricStatus === 'not_enrolled') {
      return {
        success: false,
        status: 'NOT_ENROLLED',
        outcome: 'NOT_ENROLLED',
        message: 'Person not enrolled for biometric verification. Please enroll at the Enrollment Hub.',
      };
    }
    const staffName = staffProfile?.fullName || staffProfile?.name || 'Staff Member';
    const staffRegNumber = staffProfile?.staffId || staffPersonId;
    const departmentName = staffProfile?.departmentName || 'Staff Directory';

    // 5. Query daily scans for this staff member today
    const { hasClockIn, hasClockOut } = this.getTodayStaffScans(staffPersonId, workDate);

    // 6. THIRD SAME-DAY SCAN RULE
    // "a third same-day scan is ignored totally: it is not recorded, not flagged and not stored."
    if (hasClockIn && hasClockOut) {
      return {
        success: true,
        status: 'IGNORED_THIRD_SCAN',
        ignored: true,
        staffPersonId,
        staffName,
        staffId: staffRegNumber,
        department: departmentName,
        timestamp: claimedTime,
        message: 'Daily attendance complete (both clock-in and clock-out already recorded today). Third scan ignored.',
        provisional: true,
      };
    }

    // 7. Determine Clock-In vs Clock-Out
    const clockType = !hasClockIn ? 'IN' : 'OUT';
    const eventType = clockType === 'IN' ? 'CLOCK_IN' : 'CLOCK_OUT';

    // 8. Provisional Punctuality Evaluation for Clock-In and Clock-Out
    // Uses injected policy or locally cached gate_snapshot policy (defaulting to 09:00-17:00, 60m arrival & departure grace).
    let activePolicy = this.policy;
    if (!activePolicy && this.encDb?.getRawDb) {
      try {
        const snapRow = this.encDb
          .getRawDb()
          .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'gate_snapshot' AND item_id = 'current' LIMIT 1")
          .get();
        if (snapRow?.data) {
          activePolicy = JSON.parse(snapRow.data);
        }
      } catch { }
    }

    const { provisionalPunctuality, message } = evaluateProvisionalPunctuality({
      clockType,
      hours,
      minutes,
      seconds,
      policy: activePolicy,
    });

    // 9. Check lease status
    const lease = this.checkLeaseStatus();

    // 10. Update persistent staff_daily_scans ledger
    // Survives outbox syncs, acknowledgements, app restarts, and re-baselines
    const rawDb = this.encDb.getRawDb();
    if (rawDb) {
      try {
        rawDb
          .prepare(
            `
          INSERT INTO staff_daily_scans (staff_id, work_date, scan_count, has_clock_in, has_clock_out, last_scan_at)
          VALUES (?, ?, 1, ?, ?, ?)
          ON CONFLICT(staff_id, work_date) DO UPDATE SET
            scan_count = staff_daily_scans.scan_count + 1,
            has_clock_in = CASE WHEN excluded.has_clock_in = 1 THEN 1 ELSE staff_daily_scans.has_clock_in END,
            has_clock_out = CASE WHEN excluded.has_clock_out = 1 THEN 1 ELSE staff_daily_scans.has_clock_out END,
            last_scan_at = excluded.last_scan_at
        `
          )
          .run(
            staffPersonId,
            workDate,
            clockType === 'IN' ? 1 : 0,
            clockType === 'OUT' ? 1 : 0,
            claimedTime
          );
      } catch { }
    }

    const realScannerSerial = normalizeRealScannerSerial(scanRequest.scannerSerial);

    const wireFields = {
      staffId: staffPersonId,
      workDate,
      clockType,
      monotonicMs: this.clockPort.nowMonotonicMs(),
      bootId: this.clockPort.getBootId(),
      ...(realScannerSerial ? { scannerSerial: realScannerSerial } : {}),
      matchScore,
    };

    // 11. Atomic Event Creation & Chaining (DTO-aligned envelope)
    const deviceId = await this.keyStorePort.getDeviceId();
    const eventRecord = await appendOutboxEventTransaction(this.encDb, {
      deviceId,
      eventType,
      aggregateId: staffPersonId,
      createdAt: claimedTime,
      wireEnvelope: wireFields,
      payload: {
        ...wireFields,
        staffRegistrationNumber: staffRegNumber,
        staffName,
        departmentName,
        timeZone,
        provisionalPunctuality,
        claimedTime,
        leaseExpired: lease.isExpired,
      },
      signer: (canonicalStr) => this.keyStorePort.sign(canonicalStr),
    });

    // 12. Automatic background sync trigger on capture
    if (this.onEventQueued) {
      Promise.resolve()
        .then(() => this.onEventQueued(eventRecord))
        .catch(() => { });
    } else if (this.pushEngine && this.isOnline()) {
      Promise.resolve()
        .then(() => this.pushEngine.pushBatch(50))
        .catch(() => { });
    }

    return {
      success: true,
      status: 'RECORDED',
      ignored: false,
      eventId: eventRecord.id,
      sequenceNumber: eventRecord.sequence_number,
      eventType,
      clockType,
      staffPersonId,
      staffName,
      staffId: staffRegNumber,
      department: departmentName,
      provisionalPunctuality,
      timestamp: claimedTime,
      message,
      provisional: true,
      leaseExpired: lease.isExpired,
    };
  }
}

function parseHmToMinutes(str, fallbackMins) {
  if (typeof str === 'string') {
    const m = str.trim().match(/^(\d{1,2}):(\d{2})$/);
    if (m) {
      const hh = parseInt(m[1], 10);
      const mm = parseInt(m[2], 10);
      if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
        return hh * 60 + mm;
      }
    }
  }
  return fallbackMins;
}

function resolveFiniteMinutes(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Evaluates offline gate punctuality to second-level precision matching backend
 * `computeClockPunctuality`: totalSeconds <= cutoffSeconds => on_time; > cutoffSeconds => late / late_leave.
 */
function evaluateProvisionalPunctuality({ clockType, hours, minutes, seconds = 0, policy }) {
  const totalSeconds = hours * 3600 + minutes * 60 + seconds;
  const startFallbackMins = Number.isFinite(Number(policy?.expectedStartHour))
    ? Number(policy.expectedStartHour) * 60
    : 9 * 60;
  const endFallbackMins = Number.isFinite(Number(policy?.expectedEndHour))
    ? Number(policy.expectedEndHour) * 60
    : 17 * 60;

  if (clockType === 'OUT') {
    const endMins = parseHmToMinutes(policy?.hours?.end || policy?.expectedEnd, endFallbackMins);
    const outGraceMins = resolveFiniteMinutes(
      policy?.clockOutGraceMinutes ?? policy?.clockOutGracePeriodMinutes,
      60,
    );
    const cutoffSeconds = (endMins + outGraceMins) * 60;
    const isLateOut = totalSeconds > cutoffSeconds;
    const provisionalPunctuality = isLateOut ? 'late_leave' : 'on_time';
    const message = `Clock Out Recorded • Provisional Departure (${provisionalPunctuality === 'on_time' ? 'On-Time Leave' : 'Late on Leave'}) — Server Authoritative`;
    return { provisionalPunctuality, message, totalSeconds, cutoffSeconds };
  }

  const startMins = parseHmToMinutes(policy?.hours?.start || policy?.expectedStart, startFallbackMins);
  const inGraceMins = resolveFiniteMinutes(
    policy?.gracePeriodMinutes ?? policy?.graceMinutes ?? policy?.clockInGraceMinutes ?? policy?.grace,
    60,
  );
  const cutoffSeconds = (startMins + inGraceMins) * 60;
  const isLate = totalSeconds > cutoffSeconds;
  const provisionalPunctuality = isLate ? 'late' : 'on_time';
  const message = `Clock In Recorded • Provisional (${provisionalPunctuality === 'on_time' ? 'On-Time Arrival' : 'Late Arrival'}) — Server Authoritative`;
  return { provisionalPunctuality, message, totalSeconds, cutoffSeconds };
}

module.exports = {
  GateWorkflow,
  evaluateProvisionalPunctuality,
};
