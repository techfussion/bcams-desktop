/**
 * Token Manager Test Suite (C2.4 / L7 / L8)
 *
 * Verifies that:
 * - Access token is kept strictly in memory, never written to disk
 * - Refresh token is wrapped with safeStorage and stored encrypted at rest
 * - Rotation centrally refreshes tokens
 * - Refresh failure or reuse clears all credentials and notifies renderer
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as http from 'http';
import { TokenManager } from '../../electron/auth/token-manager';

describe('Token Manager Main Process Lifecycle (C2.4 / L7 / L8)', () => {
  const testDir = path.resolve(__dirname, '../../../test-token-sandbox');
  const tokenPath = path.join(testDir, 'keys', 'refresh.token.enc');

  const mockSafeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (str: string) => Buffer.from(`ENC:${str}`),
    decryptString: (buf: Buffer) => buf.toString().replace(/^ENC:/, ''),
  };

  let server: http.Server | null = null;
  let serverPort = 0;
  let mockHandler: (req: http.IncomingMessage, res: http.ServerResponse) => void = () => {};

  beforeEach(async () => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });

    server = http.createServer((req, res) => mockHandler(req, res));
    await new Promise<void>((resolve) => {
      server!.listen(0, '127.0.0.1', () => {
        const addr = server!.address() as any;
        serverPort = addr.port;
        resolve();
      });
    });
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('stores access token in memory only and wraps refresh token on disk', () => {
    const tm = new TokenManager(tokenPath, mockSafeStorage);
    tm.storeTokens('access-token-123', 'refresh-token-456');

    // 1. Access token in memory
    expect(tm.getAccessToken()).toBe('access-token-123');

    // 2. Refresh token encrypted on disk
    expect(fs.existsSync(tokenPath)).toBe(true);
    const diskContent = fs.readFileSync(tokenPath, 'utf8');
    expect(diskContent).not.toContain('refresh-token-456');
    expect(diskContent).toContain('ENC:');
    expect(diskContent).not.toContain('access-token-123');

    // 3. Unwrapped refresh token
    expect(tm.getRefreshToken()).toBe('refresh-token-456');
    expect(tm.hasSession()).toBe(true);
  });

  it('clears both in-memory and disk credentials on logout', () => {
    const tm = new TokenManager(tokenPath, mockSafeStorage);
    tm.storeTokens('access-token-123', 'refresh-token-456');
    expect(tm.hasSession()).toBe(true);

    tm.clearTokens();

    expect(tm.getAccessToken()).toBeNull();
    expect(tm.getRefreshToken()).toBeNull();
    expect(fs.existsSync(tokenPath)).toBe(false);
    expect(tm.hasSession()).toBe(false);
  });

  it('rotates tokens successfully on 200 backend response', async () => {
    mockHandler = (req, res) => {
      if (req.url === '/auth/refresh') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          accessToken: 'rotated-access-token',
          refreshToken: 'rotated-refresh-token',
        }));
      } else {
        res.writeHead(404);
        res.end();
      }
    };

    const tm = new TokenManager(tokenPath, mockSafeStorage);
    tm.storeTokens('old-access', 'old-refresh');

    const result = await tm.rotateTokens(`http://127.0.0.1:${serverPort}`);

    expect(result.accessToken).toBe('rotated-access-token');
    expect(tm.getAccessToken()).toBe('rotated-access-token');
    expect(tm.getRefreshToken()).toBe('rotated-refresh-token');
  });

  it('forces immediate sign-out and token wipe on refresh reuse failure / 401', async () => {
    let notifiedExpired = false;
    const mockWindow = {
      isDestroyed: () => false,
      webContents: {
        send: (ch: string) => {
          if (ch === 'auth:sessionExpired') notifiedExpired = true;
        },
      },
    };

    mockHandler = (req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Refresh token revoked due to reuse' }));
    };

    const tm = new TokenManager(tokenPath, mockSafeStorage, {
      getMainWindow: () => mockWindow as any,
    });
    tm.storeTokens('compromised-access', 'compromised-refresh');

    await expect(tm.rotateTokens(`http://127.0.0.1:${serverPort}`)).rejects.toThrow(/Token rotation failed/);

    // Tokens must be immediately wiped
    expect(tm.getAccessToken()).toBeNull();
    expect(tm.getRefreshToken()).toBeNull();
    expect(fs.existsSync(tokenPath)).toBe(false);
    expect(notifiedExpired).toBe(true);
  });

  it('deduplicates concurrent rotateTokens calls to exactly one backend refresh network call', async () => {
    let refreshNetworkCalls = 0;

    mockHandler = (req, res) => {
      if (req.url === '/auth/refresh') {
        refreshNetworkCalls++;
        // Small delay to simulate realistic network latency
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            accessToken: 'concurrent-rotated-access-token',
            refreshToken: 'concurrent-rotated-refresh-token',
          }));
        }, 50);
      } else {
        res.writeHead(404);
        res.end();
      }
    };

    const tm = new TokenManager(tokenPath, mockSafeStorage);
    tm.storeTokens('initial-access', 'initial-refresh');

    // Fire 5 concurrent rotation requests simultaneously
    const results = await Promise.all([
      tm.rotateTokens(`http://127.0.0.1:${serverPort}`),
      tm.rotateTokens(`http://127.0.0.1:${serverPort}`),
      tm.rotateTokens(`http://127.0.0.1:${serverPort}`),
      tm.rotateTokens(`http://127.0.0.1:${serverPort}`),
      tm.rotateTokens(`http://127.0.0.1:${serverPort}`),
    ]);

    // Exactly one backend refresh network call executed
    expect(refreshNetworkCalls).toBe(1);

    // All callers received the identical new access token
    for (const res of results) {
      expect(res.accessToken).toBe('concurrent-rotated-access-token');
    }
    expect(tm.getAccessToken()).toBe('concurrent-rotated-access-token');
    expect(tm.getRefreshToken()).toBe('concurrent-rotated-refresh-token');
  });
});

