/**
 * BCAMS Desktop — Electron NetworkPort Adapter
 *
 * Implements the NetworkPort interface from @bcams/core for the Electron main process:
 * - Dual-factor HTTP request signing: attaches x-bcams-signature, timestamp, nonce, device-id
 * - Single-flight token refresh mutex: concurrent 401s share a single refresh call
 * - Surfacing 403 (device suspended / forbidden) and 426 (client upgrade required) to UI
 */

const crypto = require('crypto');

class ElectronNetworkPort {
  /**
   * @param {object} params
   * @param {() => string} params.getApiBaseUrl
   * @param {import('../device/device-key-manager').DeviceKeyManager} params.keyManager
   * @param {import('../auth/token-manager').TokenManager} [params.tokenManager]
   * @param {() => Promise<string> | string} [params.getDeviceId]
   * @param {(channel: string, payload: any) => void} [params.notifyUi]
   * @param {typeof fetch} [params.fetchFn]
   */
  constructor({
    getApiBaseUrl,
    keyManager,
    tokenManager = null,
    getDeviceId = null,
    notifyUi = null,
    onReachabilityResult = null,
    fetchFn = global.fetch,
  }) {
    if (typeof getApiBaseUrl !== 'function') {
      throw new Error('ElectronNetworkPort requires a getApiBaseUrl function');
    }
    this.getApiBaseUrl = getApiBaseUrl;
    this.keyManager = keyManager;
    this.tokenManager = tokenManager;
    this.getDeviceId = getDeviceId || (() => '00000000-0000-0000-0000-000000000000');
    this.notifyUi = notifyUi || (() => { });
    this.onReachabilityResult = typeof onReachabilityResult === 'function' ? onReachabilityResult : null;
    this.fetch = fetchFn || global.fetch;

    // Mutex for single-flight token refresh across concurrent requests
    this._refreshPromise = null;
  }

  /**
   * Executes an HTTP network request conforming to NetworkPort.
   *
   * @template T
   * @param {import('../../packages/core/src/ports/network.port').NetworkRequest} request
   * @returns {Promise<import('../../packages/core/src/ports/network.port').NetworkResponse<T>>}
   */
  async send(request) {
    return this._sendWithRetry(request, true);
  }

  /**
   * @private
   */
  async _sendWithRetry(request, allowRefresh) {
    const baseUrl = this.getApiBaseUrl().replace(/\/$/, '');
    const isAbsolute = request.url.startsWith('http://') || request.url.startsWith('https://');
    const fullUrl = isAbsolute ? request.url : `${baseUrl}${request.url.startsWith('/') ? '' : '/'}${request.url}`;

    const parsedUrl = new URL(fullUrl);
    const pathname = parsedUrl.pathname + parsedUrl.search;
    const method = request.method.toUpperCase();

    // Prepare headers
    const headers = {
      'Content-Type': 'application/json',
      'X-Client-Platform': 'bcams-desktop',
      ...(request.headers || {}),
    };

    // Serialize body
    let bodyString = null;
    if (request.body !== undefined && request.body !== null) {
      bodyString = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
    }

    // Attach device signature if key manager is ready
    if (this.keyManager && typeof this.keyManager.hasKey === 'function' && this.keyManager.hasKey()) {
      const timestamp = new Date().toISOString();
      const nonce = crypto.randomBytes(16).toString('hex');
      const deviceId = await this.getDeviceId();

      headers['x-device-id'] = deviceId;
      headers['x-bcams-timestamp'] = timestamp;
      headers['x-bcams-nonce'] = nonce;
      headers['x-device-timestamp'] = timestamp;
      headers['x-device-nonce'] = nonce;

      let signature;
      if (typeof this.keyManager.signRequest === 'function') {
        signature = this.keyManager.signRequest(method, pathname, request.body, timestamp, nonce);
      } else {
        const bodyHash = crypto.createHash('sha256').update(bodyString || '', 'utf8').digest('hex');
        const messageToSign = `${method}\n${pathname}\n${bodyHash}\n${timestamp}\n${nonce}`;
        signature = this.keyManager.sign(messageToSign);
      }

      headers['x-bcams-signature'] = signature;
      headers['x-device-signature'] = signature;
      headers['x-signature'] = signature;
    }

    // Attach Bearer token if present
    if (this.tokenManager && typeof this.tokenManager.getAccessToken === 'function') {
      const accessToken = this.tokenManager.getAccessToken();
      if (accessToken && !headers['Authorization'] && !headers['authorization']) {
        headers['Authorization'] = `Bearer ${accessToken}`;
      }
    }

    // Timeout signal
    const controller = new AbortController();
    const timeoutId = request.timeoutMs ? setTimeout(() => controller.abort(), request.timeoutMs) : null;

    try {
      const res = await this.fetch(fullUrl, {
        method,
        headers,
        body: bodyString,
        signal: controller.signal,
      });

      if (timeoutId) clearTimeout(timeoutId);
      if (this.onReachabilityResult) {
        this.onReachabilityResult(true, res.status);
      }

      const resHeaders = {};
      res.headers.forEach((val, key) => {
        resHeaders[key.toLowerCase()] = val;
      });

      let resData = null;
      const text = await res.text();
      try {
        resData = text ? JSON.parse(text) : null;
      } catch {
        resData = text;
      }

      // Handle 401 Unauthorized: Single-flight token refresh
      if (res.status === 401 && allowRefresh && this.tokenManager && !pathname.includes('/auth/refresh') && !pathname.includes('/auth/login')) {
        try {
          await this._executeSingleFlightRefresh(baseUrl);
          // Retry the request once with fresh token
          return await this._sendWithRetry(request, false);
        } catch {
          // Token refresh failed; proceed with original 401 response
        }
      }

      // Handle 403 Forbidden / Device Suspended: surface to UI ONLY on device-suspended error code
      if (res.status === 403) {
        const isDeviceSuspended =
          resData?.code === 'DEVICE_SUSPENDED' ||
          resData?.error === 'DEVICE_SUSPENDED' ||
          (typeof resData?.message === 'string' && resData.message.toUpperCase().includes('SUSPENDED'));

        if (isDeviceSuspended) {
          this.notifyUi('device:statusChanged', {
            status: 'SUSPENDED',
            reason: resData?.message || 'Access Forbidden / Device Suspended',
          });
        }
      }

      // Handle 426 Upgrade Required: surface to UI
      if (res.status === 426) {
        this.notifyUi('device:updateRequired', {
          minVersion: resData?.minVersion || 'unknown',
          message: resData?.message || 'Application upgrade is required by institutional policy',
        });
      }

      return {
        status: res.status,
        headers: resHeaders,
        data: resData,
      };
    } catch (err) {
      if (timeoutId) clearTimeout(timeoutId);
      if (this.onReachabilityResult) {
        this.onReachabilityResult(false, err?.message || 'Network request failed');
      }
      throw err;
    }
  }

  /**
   * Executes central token refresh with single-flight deduplication.
   * Concurrent requests coalesce onto the same refresh promise.
   * @private
   */
  async _executeSingleFlightRefresh(baseUrl) {
    if (!this._refreshPromise) {
      this._refreshPromise = (async () => {
        try {
          await this.tokenManager.rotateTokens(baseUrl);
        } finally {
          this._refreshPromise = null;
        }
      })();
    }
    return this._refreshPromise;
  }
}

module.exports = {
  ElectronNetworkPort,
};

