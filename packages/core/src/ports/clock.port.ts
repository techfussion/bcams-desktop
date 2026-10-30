/**
 * Clock Port Interface
 * 
 * Provides wall-clock and monotonic high-resolution time,
 * plus host boot session tracking for tamper and sleep/hibernate detection.
 */

export interface ClockPort {
  /** Returns current wall-clock time formatted as standard ISO-8601 string */
  nowWallClock(): string;

  /** Returns current wall-clock epoch timestamp in milliseconds */
  nowWallMs(): number;

  /** Returns continuous monotonic time in milliseconds since boot / process start */
  nowMonotonicMs(): number;

  /** Returns unique OS boot ID representing the current system boot session */
  getBootId(): string;
}

