/**
 * BCAMS Desktop — Workstation Class Capture Workflow
 *
 * Implements class session attendance capture on Workstation devices:
 * - Online-only enforcement (desktop class capture is strictly online-only)
 * - Workstations block captures when 7-day lease is expired 
 * - Geofence enforcement:
 *   - Unknown / unacquired location blocks session capture
 *   - Known outside approved venue perimeter is rejected outright with reason
 * - Biometric quality minimum verification (score >= 50)
 * - Local 1:N course roster matching with online server-side identification fallback
 * - Anti-duplicate attendance scan detection
 * - Signed event with previous hash, sequence, monotonic ms, boot ID, anchor, coordinates, and policy version
 */

const { appendOutboxEventTransaction } = require('../storage/repositories/outbox.repository');
const { normalizeRealScannerSerial } = require('../device/device-manager');

/**
 * Calculates Haversine distance in meters between two lat/lng coordinates.
 */
function calculateHaversineDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Earth radius in meters
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function isPackagedOrElectronGuiRuntime() {
  if (process.type === 'browser' || process.type === 'renderer') {
    return true;
  }
  try {
    const electron = require('electron');
    if (
      electron &&
      typeof electron === 'object' &&
      electron.app &&
      (electron.app.isPackaged || typeof electron.app.whenReady === 'function')
    ) {
      return true;
    }
  } catch {}
  return false;
}

class ClassCaptureWorkflow {
  /**
   * @param {object} params
   * @param {import('../storage/encrypted-database').EncryptedDatabase} params.encDb
   * @param {import('../core-adapters/electron-clock-port').ElectronClockPort} params.clockPort
   * @param {import('../core-adapters/electron-crypto-port').ElectronCryptoPort} params.cryptoPort
   * @param {import('../core-adapters/electron-keystore-port').ElectronKeyStorePort} params.keyStorePort
   * @param {import('../core-adapters/electron-network-port').ElectronNetworkPort} params.networkPort
   * @param {import('../scanner/template-cache-manager').TemplateCacheManager} params.templateCacheManager
   * @param {import('../device/device-manager').DeviceManager} [params.deviceManager]
   * @param {object} [params.pushEngine]
   * @param {() => boolean} [params.isOnline]
   * @param {(req: object) => Promise<string | { personId?: string; score?: number } | null> | string | { personId?: string; score?: number } | null} [params.resolveStudentForTest]
   * @param {() => boolean} [params.runtimeGuiChecker]
   */
  constructor({
    encDb,
    clockPort,
    cryptoPort,
    keyStorePort,
    networkPort,
    templateCacheManager,
    deviceManager = null,
    pushEngine = null,
    isOnline = () => true,
    resolveStudentForTest = null,
    runtimeGuiChecker = isPackagedOrElectronGuiRuntime,
  }) {
    if (!encDb) throw new Error('ClassCaptureWorkflow requires encDb');
    if (!clockPort) throw new Error('ClassCaptureWorkflow requires clockPort');
    if (!keyStorePort) throw new Error('ClassCaptureWorkflow requires keyStorePort');
    if (!templateCacheManager) throw new Error('ClassCaptureWorkflow requires templateCacheManager');

    if (resolveStudentForTest != null) {
      if (runtimeGuiChecker()) {
        throw new Error(
          'SECURITY VIOLATION: Test student resolver seam cannot be attached in packaged or Electron GUI runtime.'
        );
      }
      if (typeof resolveStudentForTest !== 'function') {
        throw new Error('resolveStudentForTest seam must be a function when provided');
      }
    }

    this.encDb = encDb;
    this.clockPort = clockPort;
    this.cryptoPort = cryptoPort;
    this.keyStorePort = keyStorePort;
    this.networkPort = networkPort;
    this.templateCacheManager = templateCacheManager;
    this.deviceManager = deviceManager;
    this.pushEngine = pushEngine;
    this.isOnline = isOnline;
    this.resolveStudentForTest = resolveStudentForTest;
  }

  /**
   * Retrieves minimum biometric quality threshold from local policy or template cache manager.
   */
  getQualityThreshold() {
    const rawDb = this.encDb.getRawDb();
    if (rawDb) {
      try {
        const row = rawDb
          .prepare("SELECT data FROM scoped_reference_data WHERE collection_name = 'policies' LIMIT 1")
          .get();
        if (row && row.data) {
          const parsed = JSON.parse(row.data);
          if (typeof parsed.biometricQualityMinimum === 'number') return parsed.biometricQualityMinimum;
          if (typeof parsed.qualityThreshold === 'number') return parsed.qualityThreshold;
        }
      } catch { }
    }
    return this.templateCacheManager ? this.templateCacheManager.getQualityMinimum() : 50;
  }

  /**
   * Workstations block captures when lease is expired.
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
   * Checks whether student has already been captured in the active session.
   *
   * @param {string} sessionId
   * @param {string} studentPersonId
   * @returns {boolean}
   */
  hasDuplicateCapture(sessionId, studentPersonId) {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) return false;

    try {
      const rows = rawDb
        .prepare('SELECT payload FROM outbox_events WHERE aggregate_id = ?')
        .all(sessionId);

      for (const row of rows) {
        let payload = {};
        try {
          payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
        } catch { }

        if (payload.studentId === studentPersonId || payload.studentPersonId === studentPersonId) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  /**
   * Looks up student record and verifies enrollment in course offering.
   *
   * @param {string} studentPersonId
   * @param {string} [courseOfferingId]
   * @returns {{ isEnrolledInInstitution: boolean, isEnrolledInCourse: boolean, profile: object | null }}
   */
  verifyStudentEnrollment(studentPersonId, courseOfferingId) {
    const rawDb = this.encDb.getRawDb();
    if (!rawDb) {
      return { isEnrolledInInstitution: true, isEnrolledInCourse: true, profile: null };
    }

    try {
      const row = rawDb
        .prepare('SELECT data FROM scoped_reference_data WHERE collection_name = ? AND item_id = ?')
        .get('students', studentPersonId);

      if (!row || !row.data) {
        return { isEnrolledInInstitution: false, isEnrolledInCourse: false, profile: null };
      }

      const profile = JSON.parse(row.data);
      if (!courseOfferingId || !profile.enrolledCourseOfferingIds) {
        return { isEnrolledInInstitution: true, isEnrolledInCourse: true, profile };
      }

      const enrolledCourses = Array.isArray(profile.enrolledCourseOfferingIds)
        ? profile.enrolledCourseOfferingIds
        : [];
      const inCourse = enrolledCourses.includes(courseOfferingId);

      return {
        isEnrolledInInstitution: true,
        isEnrolledInCourse: inCourse,
        profile,
      };
    } catch {
      return { isEnrolledInInstitution: true, isEnrolledInCourse: true, profile: null };
    }
  }

  /**
   * Processes a student attendance capture during an active class session on Workstation.
   *
   * @param {object} req
   * @param {string} req.sessionId
   * @param {string} req.courseOfferingId
   * @param {string} [req.probeMinutiae] Raw minutiae probe from scanner
   * @param {number} [req.qualityScore] Fingerprint capture quality (0-100)
   * @param {string} [req.studentPersonId] Pre-resolved student ID (for simulated/test paths)
   * @param {object} [req.coordinates] Captured GPS coordinates { latitude, longitude, accuracy, source }
   * @param {object} [req.venueCoordinates] Approved perimeter { approvedLatitude, approvedLongitude, geofenceRadiusMeters }
   * @param {string} [req.anchorId] Current calibration time anchor ID
   * @param {number} [req.policyVersion=1]
   * @param {string} [req.scannerSerial]
   * @returns {Promise<object>} Outcome response for the UI presentation layer
   */
  async captureClassAttendance(req) {
    // 1. Device Mode & State Boundary Assertion
    if (this.deviceManager) {
      const state = this.deviceManager.getState();
      if (state.status === 'DEVICE_UNKNOWN') {
        return {
          success: false,
          status: 'DEVICE_UNKNOWN',
          reason: 'DEVICE_UNKNOWN',
          message: 'This workstation is not recognised on the server. Reset device registration to continue session capture.',
        };
      }
      if (state.status === 'REVOKED' || state.status === 'SUSPENDED') {
        return {
          success: false,
          status: state.status,
          reason: state.status,
          message: `Device is ${state.status.toLowerCase()} and cannot capture attendance.`,
        };
      }
      const mode = this.deviceManager.getMode() || state.deviceRole;
      if (mode && mode !== 'WORKSTATION' && mode !== 'MOBILE_CAPTURE') {
        throw new Error(`DEVICE_MODE_VIOLATION: Class capture is prohibited on ${mode} devices.`);
      }
    }

    // 2. Online-Only Enforcement
    // "desktop class-session capture works online only."
    if (!this.isOnline()) {
      return {
        success: false,
        status: 'OFFLINE_REFUSED',
        reason: 'OFFLINE_REFUSED',
        message: 'Class session capture is online-only on workstations per institutional policy. Please connect to the campus network.',
      };
    }

    // 3. Workstation Offline Lease Expiry Check
    const lease = this.checkLeaseStatus();
    if (lease.isExpired) {
      return {
        success: false,
        status: 'LEASE_EXPIRED',
        reason: 'LEASE_EXPIRED',
        message: 'Device offline lease has expired. Workstation cannot capture attendance until lease is renewed with the central server.',
      };
    }

    // 4. Geofence Verification
    if (req.venueCoordinates) {
      const coords = req.coordinates;
      if (!coords || coords.latitude === undefined || coords.latitude === null || coords.longitude === undefined || coords.longitude === null) {
        return {
          success: false,
          status: 'GEOFENCE_UNKNOWN',
          reason: 'GEOFENCE_UNKNOWN',
          message: 'Location verification required: unable to acquire accurate GPS/network coordinates for teaching venue perimeter.',
        };
      }

      const distanceMeters = calculateHaversineDistanceMeters(
        coords.latitude,
        coords.longitude,
        req.venueCoordinates.approvedLatitude,
        req.venueCoordinates.approvedLongitude
      );

      const maxRadius = req.venueCoordinates.geofenceRadiusMeters || 100;
      if (distanceMeters > maxRadius) {
        return {
          success: false,
          status: 'GEOFENCE_REJECTED',
          reason: 'GEOFENCE_REJECTED',
          distanceMeters: Math.round(distanceMeters),
          maxRadius,
          message: `Geofence violation: device is ${Math.round(distanceMeters)}m away, exceeding approved teaching perimeter (${maxRadius}m).`,
        };
      }
    }

    // 5. Biometric Capture Quality Score from Policy
    const quality = req.qualityScore !== undefined ? req.qualityScore : 100;
    const qualityMin = this.getQualityThreshold();
    if (quality < qualityMin) {
      return {
        success: false,
        status: 'LOW_QUALITY',
        reason: 'LOW_QUALITY',
        qualityScore: quality,
        message: `Fingerprint quality insufficient (score ${quality} is below threshold ${qualityMin}). Please present finger firmly.`,
      };
    }

    // 6. Biometric Identification: Local 1:N matching with Online Server Fallback.
    // Production/Electron GUI runtime never bypasses fingerprint matching via req.studentPersonId.
    let studentId = null;
    let matchScore = 100;

    if (typeof this.resolveStudentForTest === 'function') {
      const testResolved = await this.resolveStudentForTest(req);
      if (testResolved) {
        studentId =
          typeof testResolved === 'string'
            ? testResolved
            : testResolved.personId || null;
        matchScore =
          typeof testResolved === 'object' && typeof testResolved.score === 'number'
            ? testResolved.score
            : 100;
      }
    }

    if (!studentId && req.probeMinutiae) {
      // 6a. Attempt local 1:N match against scoped session roster
      const localMatch = await this.templateCacheManager.identify(req.probeMinutiae);
      if (localMatch && localMatch.matched && localMatch.personId) {
        studentId = localMatch.personId;
        matchScore = localMatch.score || 100;
      } else if (this.networkPort && this.isOnline()) {
        // 6b. Fall back to server identify if person outside local scope and device is online
        try {
          const serverRes = await this.networkPort.send({
            method: 'POST',
            url: '/biometrics/identify',
            body: {
              probeMinutiae: req.probeMinutiae,
              courseOfferingId: req.courseOfferingId,
            },
          });

          if (serverRes.status === 200 && serverRes.data && serverRes.data.matched && serverRes.data.personId) {
            studentId = serverRes.data.personId;
            matchScore = serverRes.data.score || 100;
          }
        } catch { }
      }
    }

    if (!studentId) {
      return {
        success: false,
        status: 'NOT_ENROLLED',
        reason: 'NOT_ENROLLED',
        message: 'Biometric template not found in institutional registry. Please register at the Enrollment Hub.',
      };
    }

    // 7. Course Registration Verification
    const enrollment = this.verifyStudentEnrollment(studentId, req.courseOfferingId);
    if (!enrollment.isEnrolledInInstitution) {
      return {
        success: false,
        status: 'NOT_ENROLLED',
        reason: 'NOT_ENROLLED',
        message: 'Student is not enrolled in the institutional registry.',
      };
    }
    if (!enrollment.isEnrolledInCourse) {
      return {
        success: false,
        status: 'NOT_IN_COURSE',
        reason: 'NOT_IN_COURSE',
        message: 'Student is enrolled in institution but not registered for this course offering.',
      };
    }

    // 8. Anti-Duplicate Attendance Check
    if (this.hasDuplicateCapture(req.sessionId, studentId)) {
      return {
        success: false,
        status: 'DUPLICATE_CAPTURE',
        reason: 'DUPLICATE_CAPTURE',
        message: 'Duplicate scan: Student attendance already recorded for this session.',
      };
    }

    const claimedTime = this.clockPort.nowWallClock();
    const studentProfile = enrollment.profile;
    const studentName = studentProfile?.fullName || studentProfile?.name || 'Student';
    const matricNumber = studentProfile?.matricNumber || studentProfile?.registrationNumber || 'MATRIC';

    const realScannerSerial = normalizeRealScannerSerial(req.scannerSerial);

    const wireFields = {
      sessionId: req.sessionId,
      studentId,
      courseOfferingId: req.courseOfferingId,
      monotonicMs: this.clockPort.nowMonotonicMs(),
      bootId: this.clockPort.getBootId(),
      anchorId: req.anchorId || null,
      coordinates: req.coordinates || null,
      policyVersion: req.policyVersion || 1,
      ...(realScannerSerial ? { scannerSerial: realScannerSerial } : {}),
      matchScore,
    };

    // 9. Atomic Event Creation & Chaining (DTO-aligned envelope)
    const deviceId = await this.keyStorePort.getDeviceId();
    const eventRecord = await appendOutboxEventTransaction(this.encDb, {
      deviceId,
      eventType: 'ATTENDANCE_CAPTURE',
      aggregateId: req.sessionId,
      createdAt: claimedTime,
      wireEnvelope: wireFields,
      payload: {
        ...wireFields,
        studentName,
        matricNumber,
        claimedTime,
      },
      signer: (canonicalStr) => this.keyStorePort.sign(canonicalStr),
    });

    // 10. Immediate sync push over network
    if (this.pushEngine && this.isOnline()) {
      Promise.resolve()
        .then(() => this.pushEngine.pushBatch(10))
        .catch(() => { });
    }

    return {
      success: true,
      status: 'CAPTURED',
      eventId: eventRecord.id,
      sequenceNumber: eventRecord.sequence_number,
      sessionId: req.sessionId,
      studentId,
      studentName,
      matricNumber,
      timestamp: claimedTime,
      provisional: true,
      message: 'Student attendance captured • Provisional — Server Authoritative',
    };
  }
}

module.exports = {
  ClassCaptureWorkflow,
  calculateHaversineDistanceMeters,
};

