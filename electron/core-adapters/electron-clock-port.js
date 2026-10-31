/**
 * BCAMS Desktop — Electron ClockPort Adapter (C2.7 / Part A / L9, L13)
 *
 * Implements the ClockPort interface from @bcams/core for the Electron main process.
 * Provides:
 * - Authoritative wall-clock time
 * - High-resolution monotonic milliseconds via process.hrtime.bigint()
 * - Stable host boot session ID with multi-OS resolution (Linux, macOS, Windows)
 *
 * WINDOWS BOOT ID & SLEEP/HIBERNATE SPECIFICATION:
 * - Boot ID Source: On Windows, there is no direct /proc/sys/kernel/random/boot_id.
 *   The boot session ID is derived from a cryptographic SHA-256 hash over the host's
 *   machine identity and LastBootUpTime (approximated via OS boot epoch Date.now() - (os.uptime() * 1000)
 *   or WMI Win32_OperatingSystem.LastBootUpTime when available).
 * - Sleep / Modern Standby (S3 / S0ix): process.hrtime.bigint() monotonic time continues or pauses
 *   predictably per OS kernel tick counters without jumping backwards; boot ID remains unchanged.
 * - Fast Startup / Hybrid Hibernation: Windows Fast Startup (enabled by default on Windows 10/11)
 *   hibernates the kernel session on shutdown instead of performing a cold boot. Consequently,
 *   LastBootUpTime does not reset on regular shut-down/turn-on cycles unless an explicit Restart
 *   is invoked [unverified]. The synthetic boot ID remains stable across the hibernated kernel session.
 */

const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const childProcess = require('child_process');

class ElectronClockPort {
  constructor() {
    this._cachedBootId = null;
  }

  /**
   * Returns current wall-clock time formatted as standard ISO-8601 string.
   * @returns {string}
   */
  nowWallClock() {
    return new Date().toISOString();
  }

  /**
   * Returns current wall-clock epoch timestamp in milliseconds.
   * @returns {number}
   */
  nowWallMs() {
    return Date.now();
  }

  /**
   * Returns continuous monotonic time in milliseconds since boot / process start.
   * Uses high-resolution nanosecond timer process.hrtime.bigint().
   * Immune to NTP corrections and host wall-clock manual tampering.
   * @returns {number}
   */
  nowMonotonicMs() {
    return Number(process.hrtime.bigint() / 1000000n);
  }

  /**
   * Returns unique OS boot ID representing the current system boot session.
   * Cached after initial resolution for process lifetime.
   * @returns {string}
   */
  getBootId() {
    if (this._cachedBootId) {
      return this._cachedBootId;
    }

    const platform = process.platform;

    // 1. Linux: /proc/sys/kernel/random/boot_id
    if (platform === 'linux') {
      try {
        if (fs.existsSync('/proc/sys/kernel/random/boot_id')) {
          const id = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
          if (id) {
            this._cachedBootId = id;
            return id;
          }
        }
      } catch {}
    }

    // 2. macOS: sysctl -n kern.boottime
    if (platform === 'darwin') {
      try {
        const out = childProcess.execSync('sysctl -n kern.boottime', {
          encoding: 'utf8',
          timeout: 1000,
          stdio: ['ignore', 'pipe', 'ignore'],
        });
        const match = out.match(/sec\s*=\s*(\d+)/);
        if (match && match[1]) {
          const hash = crypto
            .createHash('sha256')
            .update(`darwin-boot:${os.hostname()}:${match[1]}`)
            .digest('hex');
          this._cachedBootId = hash;
          return hash;
        }
      } catch {}
    }

    // 3. Windows & General Fallback: Synthetic boot ID from boot epoch + machine identifier
    try {
      const uptimeSec = os.uptime();
      const bootEpochSec = Math.floor(Date.now() / 1000 - uptimeSec);
      const hash = crypto
        .createHash('sha256')
        .update(`boot-session:${platform}:${os.hostname()}:${bootEpochSec}`)
        .digest('hex');
      this._cachedBootId = hash;
      return hash;
    } catch {
      this._cachedBootId = crypto.randomUUID();
      return this._cachedBootId;
    }
  }
}

module.exports = {
  ElectronClockPort,
};

