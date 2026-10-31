export declare class AsyncMutex {
  constructor();
  runExclusive<T>(fn: () => Promise<T> | T): Promise<T>;
}
