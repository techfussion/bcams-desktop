import type { ClockPort } from '../../packages/core/src/ports/clock.port';

export declare class ElectronClockPort implements ClockPort {
  constructor();
  nowWallClock(): string;
  nowWallMs(): number;
  nowMonotonicMs(): number;
  getBootId(): string;
}

