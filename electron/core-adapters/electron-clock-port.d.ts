import type { ClockPort } from '../../packages/core/src/ports/clock.port';

export declare class ElectronClockPort implements ClockPort {
  constructor(options?: { platform?: string; getUptime?: () => number; stateFilePath?: string });
  nowWallClock(): string;
  nowWallMs(): number;
  nowMonotonicMs(): number;
  getBootId(): string;
}

