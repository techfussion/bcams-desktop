// @vitest-environment jsdom
/**
 * Automated Security Configuration Test Suite
 * 
 * Verifies BrowserWindow web preferences, CSP policy, Electron fuses,
 * IPC allowlist coverage & schema validation, navigation blocking,
 * safeStorage wrapper, deep-link protocol validation, and redacting logger.
 * 
 * Satisfies: SR-031, SR-032, SR-036, Locked Decision L7.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  WEB_PREFERENCES,
  CSP_POLICY,
  ELECTRON_FUSES_CONFIG,
  ALLOWED_IPC_CHANNELS,
  IPC_SCHEMAS,
  validateIpcSender,
  validateIpcPayload,
  isNavigationAllowed,
  shouldAllowWindowOpen,
  ALLOWED_EXTERNAL_DOMAINS,
  APP_CUSTOM_SCHEME,
  TRUSTED_APP_ORIGINS,
} from '../../electron/security-config';
import { parseDeepLink } from '../../electron/deep-link';
import { redactSensitiveData, createRedactingLogger } from '../../electron/logger';
import { SafeStorageWrapper } from '../../electron/safe-storage';
import { registerSecureIpcHandler } from '../../electron/ipc-allowlist';
import {
  isSafeStorageAvailable,
  encryptSecureString,
  decryptSecureString,
  getIncomingDeepLink,
} from '../services/electron-service';

describe('Electron Hardening & Security Configuration (C2.1 / SR-032 / SR-036)', () => {
  describe('1. BrowserWindow WebPreferences Hardening (SR-032)', () => {
    it('enforces strict process isolation boundaries', () => {
      expect(WEB_PREFERENCES.contextIsolation).toBe(true);
      expect(WEB_PREFERENCES.nodeIntegration).toBe(false);
      expect(WEB_PREFERENCES.sandbox).toBe(true);
      expect(WEB_PREFERENCES.webSecurity).toBe(true);
      expect(WEB_PREFERENCES.allowRunningInsecureContent).toBe(false);
    });

    it('points preload to secure preload script', () => {
      expect(WEB_PREFERENCES.preload).toMatch(/preload\.(js|cjs|ts)$/);
    });
  });

  describe('2. Content Security Policy (SR-036)', () => {
    it('enforces default-src none and script-src self', () => {
      expect(CSP_POLICY).toContain("default-src 'none'");
      expect(CSP_POLICY).toContain("script-src 'self'");
    });

    it('prohibits unsafe-eval and remote script/style hosts', () => {
      expect(CSP_POLICY).not.toContain("'unsafe-eval'");
      const scriptSrc = CSP_POLICY.match(/script-src ([^;]+);/)?.[1] || '';
      const styleSrc = CSP_POLICY.match(/style-src ([^;]+);/)?.[1] || '';
      expect(scriptSrc).not.toContain('https://');
      expect(scriptSrc).not.toContain('http://');
      expect(styleSrc).not.toContain('https://');
      expect(styleSrc).not.toContain('http://');
      // Only connect-src may have allowed API origins
    });

    it('limits connect-src strictly to self, local backend, and institution origin', () => {
      const match = CSP_POLICY.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      const connectSrc = match![1];
      expect(connectSrc).toContain("'self'");
      expect(connectSrc).toContain('http://localhost:8000');
      expect(connectSrc).toContain('https://api.bcams.institution.edu');
      expect(connectSrc).not.toContain('*');
    });

    it('blocks framing and object embedding', () => {
      expect(CSP_POLICY).toContain("frame-ancestors 'none'");
      expect(CSP_POLICY).toContain("base-uri 'none'");
      expect(CSP_POLICY).toContain("form-action 'none'");
    });
  });

  describe('3. Electron Fuses Configuration (Requirement 5)', () => {
    it('sets all required production security fuses', () => {
      expect(ELECTRON_FUSES_CONFIG.runAsNode).toBe(false);
      expect(ELECTRON_FUSES_CONFIG.enableNodeOptionsEnvironmentVariable).toBe(false);
      expect(ELECTRON_FUSES_CONFIG.enableNodeCliInspectArguments).toBe(false);
      expect(ELECTRON_FUSES_CONFIG.enableEmbeddedAsarIntegrityValidation).toBe(true);
      expect(ELECTRON_FUSES_CONFIG.onlyLoadAppFromAsar).toBe(true);
      expect(ELECTRON_FUSES_CONFIG.enableCookieEncryption).toBe(true);
    });
  });

  describe('4. Navigation, Webview & Window-Open Blocking (Requirement 3)', () => {
    it('allows navigation only to trusted internal app origin', () => {
      expect(isNavigationAllowed('app://app/index.html')).toBe(true);
      expect(isNavigationAllowed('app://app/login')).toBe(true);
      expect(isNavigationAllowed('http://localhost:5173/')).toBe(true); // Dev server
      
      // Untrusted or malicious targets rejected
      expect(isNavigationAllowed('https://evil.com')).toBe(false);
      expect(isNavigationAllowed('https://google.com')).toBe(false);
      expect(isNavigationAllowed('file:///etc/passwd')).toBe(false);
      expect(isNavigationAllowed('javascript:alert(1)')).toBe(false);
      expect(isNavigationAllowed('data:text/html,<h1>PWNED</h1>')).toBe(false);
    });

    it('allows external window opening only for explicitly allowlisted HTTPS domains', () => {
      for (const domain of ALLOWED_EXTERNAL_DOMAINS) {
        expect(shouldAllowWindowOpen(`https://${domain}/faq`)).toBe(true);
      }

      // Disallowed external targets
      expect(shouldAllowWindowOpen('https://attacker.org')).toBe(false);
      expect(shouldAllowWindowOpen('http://bcams.institution.edu')).toBe(false); // Insecure HTTP denied
      expect(shouldAllowWindowOpen('javascript:evil()')).toBe(false);
      expect(shouldAllowWindowOpen('file:///C:/Windows')).toBe(false);
    });
  });

  describe('5. IPC Allowlist, Schema Validation & Sender Verification (Requirement 4)', () => {
    it('verifies that every registered IPC channel is in the allowlist', () => {
      const expectedChannels = [
        'app:getVersion',
        'app:getPlatform',
        'app:getSystemTime',
        'window:minimize',
        'window:maximize',
        'window:close',
        'scanner:getStatus',
        'scanner:connect',
        'scanner:disconnect',
        'scanner:setTransport',
        'scanner:startCapture',
        'scanner:cancelCapture',
        'device:getInfo',
        'storage:isAvailable',
        'storage:encryptString',
        'storage:decryptString',
        'auth:getDeepLinkPayload',
        'auth:storeTokens',
        'auth:getAccessToken',
        'auth:refreshToken',
        'auth:clearTokens',
        'auth:hasSession',
      ];

      for (const channel of expectedChannels) {
        expect(ALLOWED_IPC_CHANNELS.has(channel)).toBe(true);
      }
    });

    it('rejects unallowed channels', () => {
      expect(ALLOWED_IPC_CHANNELS.has('shell:exec')).toBe(false);
      expect(ALLOWED_IPC_CHANNELS.has('fs:readFile')).toBe(false);
      expect(ALLOWED_IPC_CHANNELS.has('db:executeRaw')).toBe(false);
    });

    it('validates IPC sender frame URL against trusted origins', () => {
      expect(validateIpcSender('app://app/index.html')).toBe(true);
      expect(validateIpcSender('http://localhost:5173/')).toBe(true);

      // Malicious or third-party frame origins rejected
      expect(validateIpcSender('https://attacker.com')).toBe(false);
      expect(validateIpcSender('file:///Users/hacker/exploit.html')).toBe(false);
      expect(validateIpcSender('')).toBe(false);
      expect(validateIpcSender(null as any)).toBe(false);
    });

    it('validates payload schemas for parameterized IPC calls', () => {
      // scanner:connect
      expect(validateIpcPayload('scanner:connect', ['usb'])).toEqual({ valid: true, data: { transport: 'usb' } });
      expect(validateIpcPayload('scanner:connect', ['bluetooth'])).toEqual({ valid: true, data: { transport: 'bluetooth' } });
      expect(validateIpcPayload('scanner:connect', ['invalid_bus'])).toEqual({ valid: false, error: expect.any(String) });

      // scanner:setTransport
      expect(validateIpcPayload('scanner:setTransport', ['none'])).toEqual({ valid: true, data: { transport: 'none' } });
      expect(validateIpcPayload('scanner:setTransport', [123])).toEqual({ valid: false, error: expect.any(String) });

      // storage:encryptString
      expect(validateIpcPayload('storage:encryptString', ['sensitive-token-123'])).toEqual({ valid: true, data: { plaintext: 'sensitive-token-123' } });
      expect(validateIpcPayload('storage:encryptString', [''])).toEqual({ valid: false, error: expect.any(String) });
      expect(validateIpcPayload('storage:encryptString', [null])).toEqual({ valid: false, error: expect.any(String) });

      // storage:decryptString
      expect(validateIpcPayload('storage:decryptString', ['0a1b2c3d'])).toEqual({ valid: true, data: { ciphertextHex: '0a1b2c3d' } });
      expect(validateIpcPayload('storage:decryptString', ['not-hex-!!!'])).toEqual({ valid: false, error: expect.any(String) });
    });
  });

  describe('6. Deep-Link Protocol Strict Parsing (Requirement 7)', () => {
    it('correctly parses valid activation link', () => {
      const url = 'bcams://activate?token=abc123def456ghi789&email=student@institution.edu';
      const result = parseDeepLink(url);
      expect(result).toEqual({
        route: 'activate',
        token: 'abc123def456ghi789',
        email: 'student@institution.edu',
      });
    });

    it('correctly parses valid password reset link', () => {
      const url = 'bcams://reset-password?token=FEDCBA9876543210FEDCBA9876543210';
      const result = parseDeepLink(url);
      expect(result).toEqual({
        route: 'reset-password',
        token: 'FEDCBA9876543210FEDCBA9876543210',
      });
    });

    it('rejects malformed, injected, or unknown deep links', () => {
      expect(parseDeepLink('bcams://admin-override')).toBeNull();
      expect(parseDeepLink('http://activate?token=123')).toBeNull();
      expect(parseDeepLink('bcams://activate?token=short')).toBeNull(); // Less than 16 chars
      expect(parseDeepLink('bcams://activate?token=<script>alert(1)</script>')).toBeNull();
      expect(parseDeepLink('bcams://activate?token=abc123def456ghi789&email=bad-email')).toBeNull();
    });
  });

  describe('7. SafeStorage Wrapper & DPAPI Security Document (Requirement 8)', () => {
    it('encrypts and decrypts strings when safeStorage is available', () => {
      const mockSafeStorage = {
        isEncryptionAvailable: () => true,
        encryptString: (str: string) => Buffer.from(`encrypted:${str}`),
        decryptString: (buf: Buffer) => buf.toString().replace('encrypted:', ''),
      };

      const wrapper = new SafeStorageWrapper(mockSafeStorage as any);
      expect(wrapper.isAvailable()).toBe(true);

      const plaintext = 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature';
      const encryptedHex = wrapper.encrypt(plaintext);
      expect(encryptedHex).not.toBe(plaintext);
      expect(typeof encryptedHex).toBe('string');

      const decrypted = wrapper.decrypt(encryptedHex);
      expect(decrypted).toBe(plaintext);
    });

    it('fails closed when encryption is unavailable', () => {
      const unavailableStorage = {
        isEncryptionAvailable: () => false,
      };

      const wrapper = new SafeStorageWrapper(unavailableStorage as any);
      expect(wrapper.isAvailable()).toBe(false);
      expect(() => wrapper.encrypt('secret')).toThrow(/safeStorage encryption is unavailable/);
    });

    it('documents Windows DPAPI security boundary limitations', () => {
      expect(SafeStorageWrapper.WINDOWS_DPAPI_SECURITY_NOTE).toContain('Windows');
      expect(SafeStorageWrapper.WINDOWS_DPAPI_SECURITY_NOTE).toContain('DPAPI');
      expect(SafeStorageWrapper.WINDOWS_DPAPI_SECURITY_NOTE).toContain('malware running as the same user');
    });
  });

  describe('8. Redacting Logger (Requirement 9)', () => {
    it('redacts Bearer tokens, passwords, and secrets', () => {
      const input = 'Request headers: Authorization: Bearer eyJhbGciOiJSUzI1NiIsImV4cCI6MTgwMDAwMDAwMH0.abc.def and password="SecretPassword123"';
      const output = redactSensitiveData(input);

      expect(output).not.toContain('eyJhbGciOiJSUzI1NiIsImV4cCI6MTgwMDAwMDAwMH0.abc.def');
      expect(output).not.toContain('SecretPassword123');
      expect(output).toContain('[REDACTED]');
    });

    it('redacts biometric minutiae and probe templates', () => {
      const input = 'Biometric payload: minutiae: "48_points_extracted" probeHash: "a1b2c3d4e5"';
      const output = redactSensitiveData(input);

      expect(output).not.toContain('48_points_extracted');
      expect(output).toContain('[REDACTED]');
    });

    it('redacts personal identifiers (NIN, phone, email)', () => {
      const input = 'Staff contact: user@institution.edu phone: +2348012345678 NIN: 12345678901';
      const output = redactSensitiveData(input);

      expect(output).not.toContain('user@institution.edu');
      expect(output).not.toContain('+2348012345678');
      expect(output).not.toContain('12345678901');
      expect(output).toContain('[REDACTED]');
    });
  });

  describe('9. Secure IPC Registration and Dispatch Guard (Requirement 4)', () => {
    it('throws when attempting to register an unallowlisted IPC channel', () => {
      const mockIpcMain = { handle: vi.fn() };
      expect(() => {
        registerSecureIpcHandler(mockIpcMain as any, 'unauthorized:channel', vi.fn());
      }).toThrow(/Cannot register unallowlisted IPC channel/);
    });

    it('rejects invocations from untrusted frame origins', async () => {
      let registeredHandler: any = null;
      const mockIpcMain = {
        handle: (channel: string, fn: any) => {
          registeredHandler = fn;
        },
      };

      registerSecureIpcHandler(mockIpcMain as any, 'scanner:getStatus', () => ({ ok: true }));
      expect(registeredHandler).toBeDefined();

      const untrustedEvent = {
        senderFrame: { url: 'https://malicious-website.com' },
      };

      await expect(registeredHandler(untrustedEvent)).rejects.toThrow(/Forbidden: untrusted sender frame origin/);
    });

    it('rejects invocations with invalid schema payloads', async () => {
      let registeredHandler: any = null;
      const mockIpcMain = {
        handle: (channel: string, fn: any) => {
          registeredHandler = fn;
        },
      };

      registerSecureIpcHandler(mockIpcMain as any, 'scanner:setTransport', (_: any, data: any) => data);
      
      const trustedEvent = {
        senderFrame: { url: 'app://app/index.html' },
      };

      await expect(registeredHandler(trustedEvent, 'invalid_transport_type')).rejects.toThrow(/Bad Request/);
    });

    it('redacts sensitive data in errors thrown by handlers', async () => {
      let registeredHandler: any = null;
      const mockIpcMain = {
        handle: (channel: string, fn: any) => {
          registeredHandler = fn;
        },
      };

      registerSecureIpcHandler(mockIpcMain as any, 'storage:encryptString', () => {
        throw new Error('Database failed with password="SecretPassword123" and token=eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.abc.def');
      });

      const trustedEvent = {
        senderFrame: { url: 'app://app/index.html' },
      };

      try {
        await registeredHandler(trustedEvent, 'valid-plaintext');
        expect.unreachable('Should have thrown');
      } catch (err: any) {
        expect(err.message).not.toContain('SecretPassword123');
        expect(err.message).not.toContain('eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.abc.def');
        expect(err.message).toContain('[REDACTED]');
      }
    });
  });

  describe('10. Electron Service Renderer Integration', () => {
    it('provides safe fallbacks when running outside Electron', async () => {
      delete (window as any).bcamsDesktop;

      expect(await isSafeStorageAvailable()).toBe(false);
      expect(await getIncomingDeepLink()).toBeNull();
      await expect(encryptSecureString('test')).rejects.toThrow(/Native safeStorage is only available/);
      await expect(decryptSecureString('1234')).rejects.toThrow(/Native safeStorage is only available/);
    });

    it('delegates to window.bcamsDesktop when available', async () => {
      (window as any).bcamsDesktop = {
        isStorageAvailable: vi.fn().mockResolvedValue(true),
        encryptString: vi.fn().mockResolvedValue('aabbcc'),
        decryptString: vi.fn().mockResolvedValue('decrypted-token'),
        getDeepLinkPayload: vi.fn().mockResolvedValue({ route: 'activate', token: 'token123' }),
      };

      expect(await isSafeStorageAvailable()).toBe(true);
      expect(await encryptSecureString('secret')).toBe('aabbcc');
      expect(await decryptSecureString('aabbcc')).toBe('decrypted-token');
      expect(await getIncomingDeepLink()).toEqual({ route: 'activate', token: 'token123' });
    });
  });
});
