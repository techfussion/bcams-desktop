/**
 * BCAMS Desktop — Gate Attendance Terminal Workflow (C2.7 / Part B / L4, L5, L11, O2)
 *
 * Implements the operational workflow for Gate Terminals:
 * - Local 1:N biometric identification against decrypted-in-memory staff roster
 * - Single clock-in and single clock-out per staff member per calendar day
 * - THIRD SAME-DAY SCAN RULE (Locked Decision L11):
 *   A third same-day scan is TOTALLY IGNORED:
 *   - Displays clear explanatory message
 *   - Creates ZERO events, ZERO outbox rows, and ZERO flags
 * - Provisional punctuality display: 9:00 AM expected, 60-minute grace period
 * - Server is strictly authoritative for final attendance outcomes (Locked Decision L5)
 * - Offline lease expiry handling: Gate Terminals continue working with lease_expired flag (Decision O2)
 */

const { appendOutboxEventTransaction } = require('../storage/repositories/outbox.repository');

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
    isOnline = () => true,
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
    this.isOnline = isOnline;
  }

  /**
   * Evaluates offline lease status per Decision O2 (7-day default lease).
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
    } catch {}
    return null;
  }

  /**
   * Retrieves today's clock events for a staff member from outbox_events.
   *
   * @param {string} staffPersonId
   * @param {string} workDate YYYY-MM-DD
   * @returns {{ hasClockIn: boolean, hasClockOut: boolean }}
   */
  getTodayStaffScans(staffPersonId, workDate) {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return { hasClockIn: false, hasClockOut: false };

    try {
      const rows = rawDb
        .prepare(
          `SELECT event_type, payload FROM outbox_events WHERE aggregate_id = ? OR payload LIKE ?`
        )
        .all(staffPersonId, `%"staffId":"${staffPersonId}"%`);

      let hasClockIn = false;
      let hasClockOut = false;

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
          }
          if (type === 'CLOCK_OUT' || type === 'clock_out' || payload.clockType === 'OUT') {
            hasClockOut = true;
          }
        }
      }

      return { hasClockIn, hasClockOut };
    } catch {
      return { hasClockIn: false, hasClockOut: false };
    }
  }

  /**
   * Processes a staff biometric attendance scan at the Gate Terminal.
   *
   * @param {object} scanRequest
   * @param {string} [scanRequest.probeMinutiae] Raw minutiae probe from sensor
   * @param {number} [scanRequest.qualityScore] Fingerprint capture quality (0-100)
   * @param {string} [scanRequest.personId] Direct person ID (if pre-identified or simulated)
   * @param {string} [scanRequest.scannerSerial] Connected scanner hardware serial
   * @returns {Promise<object>} Outcome response for the UI presentation layer
   */
  async processGateScan(scanRequest) {
    // 1. Device Mode Boundary Assertion (Locked Decision L4)
    if (this.deviceManager) {
      const mode = this.deviceManager.getMode() || this.deviceManager.getState().deviceRole;
      if (mode && mode !== 'GATE_TERMINAL') {
        throw new Error(`DEVICE_MODE_VIOLATION: Gate scan is prohibited on ${mode} devices.`);
      }
    }

    const claimedTime = this.clockPort.nowWallClock();
    const workDate = claimedTime.slice(0, 10); // YYYY-MM-DD

    // 2. Biometric Quality Minimum (Rule R-016 / SRS FR-2.2)
    const quality = scanRequest.qualityScore !== undefined ? scanRequest.qualityScore : 100;
    const qualityMin = this.templateCacheManager.getQualityMinimum();
    if (quality < qualityMin) {
      return {
        success: false,
        status: 'LOW_QUALITY',
        qualityScore: quality,
        message: `Fingerprint quality insufficient (score ${quality} is below threshold ${qualityMin}). Please present finger firmly.`,
      };
    }

    // 3. 1:N Biometric Identification against loaded scoped roster
    let staffPersonId = scanRequest.personId || null;
    let matchScore = 100;

    if (!staffPersonId && scanRequest.probeMinutiae) {
      const matchResult = await this.templateCacheManager.identify(scanRequest.probeMinutiae);
      if (!matchResult || !matchResult.matched || !matchResult.personId) {
        return {
          success: false,
          status: 'NO_MATCH',
          message: 'Staff member not recognized. Please present finger again or enroll at the Enrollment Hub.',
        };
      }
      staffPersonId = matchResult.personId;
      matchScore = matchResult.score || 100;
    }

    if (!staffPersonId) {
      return {
        success: false,
        status: 'IDENTIFICATION_FAILED',
        message: 'No personnel identity resolved from biometric presentation.',
      };
    }

    // 4. Retrieve Staff Profile from local scoped reference data
    const staffProfile = this.getStaffProfile(staffPersonId);
    const staffName = staffProfile?.fullName || staffProfile?.name || 'Staff Member';
    const staffRegNumber = staffProfile?.staffId || staffPersonId;
    const departmentName = staffProfile?.departmentName || 'Staff Directory';

    // 5. Query daily scans for this staff member today
    const { hasClockIn, hasClockOut } = this.getTodayStaffScans(staffPersonId, workDate);

    // 6. THIRD SAME-DAY SCAN RULE (Locked Decision L11)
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

    // 8. Provisional Punctuality Evaluation for Clock-In (L5, L11)
    // Expected hours: 9:00 AM, 60-minute grace period (until 10:00 AM).
    let provisionalPunctuality = null;
    let message = '';

    if (clockType === 'IN') {
      const timePart = claimedTime.slice(11, 16); // e.g. "09:15"
      const [hStr, mStr] = timePart.split(':');
      const hours = parseInt(hStr, 10);
      const minutes = parseInt(mStr, 10);
      const isLate = hours > 10 || (hours === 10 && minutes > 0);
      provisionalPunctuality = isLate ? 'late' : 'on_time';
      message = `Clock In Recorded • Provisional (${provisionalPunctuality === 'on_time' ? 'On-Time Arrival' : 'Late Arrival'}) — Server Authoritative`;
    } else {
      message = 'Clock Out Recorded • Provisional Departure — Server Authoritative';
    }

    // 9. Check lease status (Decision O2)
    const lease = this.checkLeaseStatus();

    // 10. Atomic Event Creation & Chaining (Item 5 / L3 / L5)
    const deviceId = await this.keyStorePort.getDeviceId();
    const eventRecord = await appendOutboxEventTransaction(this.encDb, {
      deviceId,
      eventType,
      aggregateId: staffPersonId,
      createdAt: claimedTime,
      payload: {
        staffId: staffPersonId,
        staffRegistrationNumber: staffRegNumber,
        staffName,
        departmentName,
        workDate,
        clockType,
        provisionalPunctuality,
        claimedTime,
        monotonicMs: this.clockPort.nowMonotonicMs(),
        bootId: this.clockPort.getBootId(),
        scannerSerial: scanRequest.scannerSerial || 'ZK-OPTICAL-SENSOR',
        matchScore,
        leaseExpired: lease.isExpired,
      },
      signer: (canonicalStr) => this.keyStorePort.sign(canonicalStr),
    });

    // 11. Optional non-blocking background push if online
    if (this.pushEngine && this.isOnline()) {
      Promise.resolve()
        .then(() => this.pushEngine.pushBatch(50))
        .catch(() => {});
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

module.exports = {
  GateWorkflow,
};
