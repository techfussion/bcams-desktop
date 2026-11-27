/**
 * BCAMS Desktop — Backend Reachability Monitor
 *
 * Determines whether the central BCAMS backend is actually reachable based on
 * recent successful HTTP contact (/health or API responses) rather than merely
 * checking OS network interface presence.
 *
 * Default timings ensure unreachable -> Offline and recovered -> Online
 * transitions surface well within 30 seconds:
 * - probeIntervalMs: 10s
 * - requestTimeoutMs: 4s
 * - staleThresholdMs: 25s
 */

const DEFAULT_PROBE_INTERVAL_MS = 10000;
const DEFAULT_STALE_THRESHOLD_MS = 25000;
const DEFAULT_REQUEST_TIMEOUT_MS = 4000;

class BackendConnectivityMonitor {
  /**
   * @param {object} options
   * @param {() => string} options.getApiBaseUrl
   * @param {typeof fetch} [options.fetchFn]
   * @param {() => number} [options.now]
   * @param {(isOnline: boolean) => void} [options.onStatusChanged]
   * @param {number} [options.probeIntervalMs]
   * @param {number} [options.staleThresholdMs]
   * @param {number} [options.requestTimeoutMs]
   * @param {object} [options.logger]
   */
  constructor({
    getApiBaseUrl,
    fetchFn = null,
    now = () => Date.now(),
    onStatusChanged = null,
    probeIntervalMs = DEFAULT_PROBE_INTERVAL_MS,
    staleThresholdMs = DEFAULT_STALE_THRESHOLD_MS,
    requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    logger = console,
  }) {
    if (typeof getApiBaseUrl !== 'function') {
      throw new Error('BackendConnectivityMonitor requires getApiBaseUrl function');
    }
    this.getApiBaseUrl = getApiBaseUrl;
    this.fetchFn = fetchFn || ((...args) => globalThis.fetch(...args));
    this.now = now;
    this.onStatusChanged = onStatusChanged;
    this.probeIntervalMs = probeIntervalMs;
    this.staleThresholdMs = staleThresholdMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.logger = logger;

    this.lastSuccessfulContactAtMs = null;
    this.lastProbeSucceeded = false;
    this.consecutiveFailures = 0;
    this.lastFailureReason = null;
    this._timer = null;
    this._inFlight = null;
    this._lastNotifiedOnline = false;
  }

  /**
   * Returns true only if the backend was reached recently within staleThresholdMs
   * and the latest contact did not report an unreachable/down error.
   *
   * @param {number} [nowMs]
   * @returns {boolean}
   */
  isOnline(nowMs = this.now()) {
    const baseUrl = this.getApiBaseUrl();
    if (!baseUrl || typeof baseUrl !== 'string' || !baseUrl.trim()) {
      return false;
    }
    if (!this.lastProbeSucceeded || this.lastSuccessfulContactAtMs === null) {
      return false;
    }
    return nowMs - this.lastSuccessfulContactAtMs <= this.staleThresholdMs;
  }

  _emitTransitionIfNeeded(nowMs = this.now()) {
    const nextOnline = this.isOnline(nowMs);
    if (nextOnline !== this._lastNotifiedOnline) {
      this._lastNotifiedOnline = nextOnline;
      if (typeof this.onStatusChanged === 'function') {
        try {
          this.onStatusChanged(nextOnline);
        } catch (err) {
          this.logger?.warn?.(`Connectivity transition callback error: ${err?.message || err}`);
        }
      }
    }
    return nextOnline;
  }

  recordSuccess(nowMs = this.now()) {
    this.lastSuccessfulContactAtMs = nowMs;
    this.lastProbeSucceeded = true;
    this.consecutiveFailures = 0;
    this.lastFailureReason = null;
    return this._emitTransitionIfNeeded(nowMs);
  }

  recordFailure(reason = 'Backend unreachable', nowMs = this.now()) {
    this.lastProbeSucceeded = false;
    this.consecutiveFailures += 1;
    this.lastFailureReason = reason;
    return this._emitTransitionIfNeeded(nowMs);
  }

  /**
   * Classifies HTTP responses from the backend API origin:
   * - HTTP < 500 (including 401/403/404) proves the backend process responded.
   * - HTTP 502/503/504 (gateway/proxy down) or >= 500 on /health marks unreachable.
   */
  recordHttpStatus(status, nowMs = this.now(), isHealthEndpoint = false) {
    if (typeof status !== 'number' || status <= 0) {
      return this.recordFailure('No HTTP status received', nowMs);
    }
    if (status === 502 || status === 503 || status === 504 || (isHealthEndpoint && status >= 500)) {
      return this.recordFailure(`HTTP ${status}`, nowMs);
    }
    return this.recordSuccess(nowMs);
  }

  /**
   * Executes a single-flight reachability check against GET /health.
   */
  async checkNow() {
    if (this._inFlight) {
      return this._inFlight;
    }

    const baseUrlRaw = this.getApiBaseUrl();
    const baseUrl = typeof baseUrlRaw === 'string' ? baseUrlRaw.trim().replace(/\/$/, '') : '';
    if (!baseUrl) {
      this.recordFailure('API origin not configured');
      return {
        isOnline: false,
        lastSuccessfulContactAtMs: this.lastSuccessfulContactAtMs,
        status: null,
      };
    }

    this._inFlight = (async () => {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), this.requestTimeoutMs);
      try {
        const res = await this.fetchFn(`${baseUrl}/health`, {
          method: 'GET',
          headers: { 'X-Client-Platform': 'bcams-desktop' },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        const nowMs = this.now();
        this.recordHttpStatus(res.status, nowMs, true);
        return {
          isOnline: this.isOnline(nowMs),
          lastSuccessfulContactAtMs: this.lastSuccessfulContactAtMs,
          status: res.status,
        };
      } catch (err) {
        clearTimeout(timeoutId);
        const nowMs = this.now();
        this.recordFailure(err?.message || 'Network request failed', nowMs);
        return {
          isOnline: this.isOnline(nowMs),
          lastSuccessfulContactAtMs: this.lastSuccessfulContactAtMs,
          status: null,
        };
      } finally {
        this._inFlight = null;
      }
    })();

    return this._inFlight;
  }

  start() {
    if (this._timer) return;
    this.checkNow().catch(() => { });
    this._timer = setInterval(() => {
      this.checkNow().catch(() => { });
    }, this.probeIntervalMs);
    if (typeof this._timer.unref === 'function') {
      this._timer.unref();
    }
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}

module.exports = {
  BackendConnectivityMonitor,
  DEFAULT_PROBE_INTERVAL_MS,
  DEFAULT_STALE_THRESHOLD_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
};

