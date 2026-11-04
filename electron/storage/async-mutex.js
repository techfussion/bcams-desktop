/**
 * BCAMS Desktop — Asynchronous Mutex Serializer
 *
 * Provides serialized asynchronous mutual exclusion for SQLite database connection writers.
 * Guarantees that concurrent transactional writes do not overlap or conflict.
 */

class AsyncMutex {
  constructor() {
    this._queue = Promise.resolve();
  }

  /**
   * Runs an asynchronous critical section exclusively.
   * @template T
   * @param {() => Promise<T> | T} fn
   * @returns {Promise<T>}
   */
  async runExclusive(fn) {
    let release;
    const waitPromise = new Promise((resolve) => {
      release = resolve;
    });

    const currentQueue = this._queue;
    this._queue = this._queue.then(() => waitPromise);

    await currentQueue;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

module.exports = {
  AsyncMutex,
};
