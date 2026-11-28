/**
 * Deterministic Simulation Fake Clock
 * 
 * Provides discrete control over wall-clock time, monotonic increments,
 * and system reboots for repeatable test scenarios.
 */
import type { ClockPort } from '../ports/clock.port.js';

export class FakeClock implements ClockPort {
  private wallTimeMs: number;
  private monotonicMs: number;
  private bootId: string;
  private rebootCounter = 1;

  constructor(
    initialWallIso = '2026-10-30T09:00:00.000Z',
    initialMonotonicMs = 1000,
    initialBootId?: string
  ) {
    this.wallTimeMs = new Date(initialWallIso).getTime();
    this.monotonicMs = initialMonotonicMs;
    this.bootId = initialBootId ?? `boot-session-${this.rebootCounter}`;
  }

  nowWallClock(): string {
    return new Date(this.wallTimeMs).toISOString();
  }

  nowWallMs(): number {
    return this.wallTimeMs;
  }

  nowMonotonicMs(): number {
    return this.monotonicMs;
  }

  getBootId(): string {
    return this.bootId;
  }

  /**
   * Advances both wall clock and monotonic timer by deltaMs.
   */
  advance(deltaMs: number): void {
    if (deltaMs < 0) {
      throw new Error('Cannot advance clock backwards');
    }
    this.wallTimeMs += deltaMs;
    this.monotonicMs += deltaMs;
  }

  /**
   * Advances monotonic timer independently of wall clock.
   */
  advanceMonotonic(deltaMs: number): void {
    if (deltaMs < 0) {
      throw new Error('Cannot advance monotonic clock backwards');
    }
    this.monotonicMs += deltaMs;
  }

  /**
   * Modifies wall clock independently of monotonic counter (simulates host clock tampering or NTP adjustments).
   */
  setWallClock(iso: string): void {
    this.wallTimeMs = new Date(iso).getTime();
  }

  /**
   * Simulates host OS reboot: increments bootId and resets monotonic counter.
   */
  reboot(newBootId?: string): void {
    this.rebootCounter++;
    this.bootId = newBootId ?? `boot-session-${this.rebootCounter}`;
    this.monotonicMs = 100; // Reset monotonic counter
  }
}

