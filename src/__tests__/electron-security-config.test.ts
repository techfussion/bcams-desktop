// @vitest-environment jsdom
/**
 * Automated Security Configuration Test Suite (C2.1 / C2.1b Hardening)
 * 
 * Verifies:
 * 1. WebPreferences & DevTools lockdown
 * 2. Dynamic CSP connect-src generation & dev origins
 * 3. Authoritative Electron Fuses definition (grantFileProtocolExtraPrivileges: false)
 * 4. Navigation guard (will-navigate & will-redirect)
 * 5. App protocol asset resolution & directory traversal prevention
 * 6. External-link allowlist (rejection of suffix tricks, userinfo, non-HTTPS)
 * 7. IPC allowlist (safeStorage channels removed, preload exposes zero storage)
 * 8. Exhaustive schemas on all registered IPC channels (rejection of extra args on no-payload channels)
 * 9. Main-process SafeStorageWrapper
 * 10. Deep link protocol parsing (drops email, accepts token)
 * 11. Redacting logger (URL query tokens, activation codes, nested objects, error stacks)
 * 12. Crash reporter verification (crashReporter.start is never called)
 * 
 * Satisfies: SR-031, SR-032, SR-036, Locked Decision L7.
 */
import { describe, it, expect, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import {
  WEB_PREFERENCES,
  getWebPreferences,
  CSP_POLICY,
  getCspPolicy,
  AUTHORITATIVE_FUSES,
  ELECTRON_FUSES_CONFIG,
  ALLOWED_IPC_CHANNELS,
  IPC_SCHEMAS,
  NO_PAYLOAD_SCHEMA,
  validateIpcSender,
  validateIpcPayload,
  isNavigationAllowed,
  shouldAllowWindowOpen,
  resolveAppAssetPath,
  ALLOWED_EXTERNAL_DOMAINS,
  APP_CUSTOM_SCHEME,
  TRUSTED_APP_ORIGINS,
} from '../../electron/security-config';
import { parseDeepLink } from '../../electron/deep-link';
import { redactSensitiveData, createRedactingLogger } from '../../electron/logger';
import { SafeStorageWrapper } from '../../electron/safe-storage';
import { registerSecureIpcHandler } from '../../electron/ipc-allowlist';
import { getIncomingDeepLink } from '../services/electron-service';

describe('Electron Hardening & Security Configuration (C2.1b)', () => {
  describe('1. BrowserWindow WebPreferences & DevTools Lockdown (Requirement 6 / SR-032)', () => {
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

    it('disables DevTools when application is packaged (Requirement 6)', () => {
      const prodPrefs = getWebPreferences({ isPackaged: true });
      expect(prodPrefs.devTools).toBe(false);
      expect(prodPrefs.contextIsolation).toBe(true);
      expect(prodPrefs.nodeIntegration).toBe(false);
      expect(prodPrefs.sandbox).toBe(true);
    });

    it('allows DevTools only during local development', () => {
      const devPrefs = getWebPreferences({ isPackaged: false });
      expect(devPrefs.devTools).toBe(true);
    });
  });

  describe('2. Dynamic Content Security Policy (Requirement 3 / SR-036)', () => {
    it('enforces default-src none, script-src self, and no unsafe-eval', () => {
      const policy = getCspPolicy({ isPackaged: true });
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("script-src 'self'");
      expect(policy).not.toContain("'unsafe-eval'");
      expect(policy).toContain("frame-ancestors 'none'");
      expect(policy).toContain("base-uri 'none'");
      expect(policy).toContain("form-action 'none'");
    });

    it('derives connect-src from configuration and excludes dev origins in production (Requirement 3)', () => {
      const prodCsp = getCspPolicy({ isPackaged: true, apiUrl: 'https://api.institution.edu/api/v1' });
      expect(prodCsp).toContain("connect-src 'self' https://api.institution.edu");
      expect(prodCsp).not.toContain('http://localhost:3000');
      expect(prodCsp).not.toContain('http://localhost:8000');
      expect(prodCsp).not.toContain('https://api.bcams.institution.edu');
      expect(prodCsp).not.toContain('ws://');
    });

    it('restricts connect-src strictly to self when no API URL is configured in production', () => {
      const prodCsp = getCspPolicy({ isPackaged: true, apiUrl: '' });
      const match = prodCsp.match(/connect-src ([^;]+);/);
      expect(match).not.toBeNull();
      expect(match![1].trim()).toBe("'self'");
      expect(prodCsp).not.toContain('localhost');
      expect(prodCsp).not.toContain('https://api.bcams.institution.edu');
    });

    it('allows local dev origins only when !app.isPackaged', () => {
      const devCsp = getCspPolicy({ isPackaged: false });
      expect(devCsp).toContain('http://localhost:3000');
      expect(devCsp).toContain('ws://localhost:3000');
      expect(devCsp).toContain('http://localhost:5173');
      expect(devCsp).toContain('ws://localhost:5173');
      expect(devCsp).not.toContain('8000');
    });

    it('verifies index.html does not contain hardcoded placeholder or localhost connect-src', () => {
      const indexPath = path.resolve(__dirname, '../../index.html');
      const indexContent = fs.readFileSync(indexPath, 'utf8');
      expect(indexContent).not.toContain('http://localhost:8000');
      expect(indexContent).not.toContain('https://api.bcams.institution.edu');
      expect(indexContent).not.toContain('http-equiv="Content-Security-Policy"');
      expect(indexContent).not.toContain('connect-src');
    });
  });

  describe('3. Electron Fuses Configuration (Requirement 4)', () => {
    it('defines authoritative production security fuses including grantFileProtocolExtraPrivileges', () => {
      expect(AUTHORITATIVE_FUSES.runAsNode).toBe(false);
      expect(AUTHORITATIVE_FUSES.enableCookieEncryption).toBe(true);
      expect(AUTHORITATIVE_FUSES.enableNodeOptionsEnvironmentVariable).toBe(false);
      expect(AUTHORITATIVE_FUSES.enableNodeCliInspectArguments).toBe(false);
      expect(AUTHORITATIVE_FUSES.enableEmbeddedAsarIntegrityValidation).toBe(true);
      expect(AUTHORITATIVE_FUSES.onlyLoadAppFromAsar).toBe(true);
      expect(AUTHORITATIVE_FUSES.grantFileProtocolExtraPrivileges).toBe(false);
    });

    it('aliases ELECTRON_FUSES_CONFIG to AUTHORITATIVE_FUSES', () => {
      expect(ELECTRON_FUSES_CONFIG).toEqual(AUTHORITATIVE_FUSES);
    });
  });

  describe('4. Navigation & App Protocol Hardening (Requirement 5)', () => {
    it('allows only trusted app origins for navigation and will-redirect', () => {
      expect(isNavigationAllowed('app://app/index.html')).toBe(true);
      expect(isNavigationAllowed('app://app/login')).toBe(true);
      expect(isNavigationAllowed('http://localhost:5173/')).toBe(true);

      expect(isNavigationAllowed('https://google.com')).toBe(false);
      expect(isNavigationAllowed('http://evil.com')).toBe(false);
      expect(isNavigationAllowed('file:///etc/passwd')).toBe(false);
      expect(isNavigationAllowed('javascript:alert(1)')).toBe(false);
      expect(isNavigationAllowed('data:text/html,<h1>PWNED</h1>')).toBe(false);
    });

    it('rejects path traversal in resolveAppAssetPath (.., encoded .., absolute, non-app hosts)', () => {
      const distDir = path.resolve(__dirname, '../../dist');

      // Traversal using ..
      expect(resolveAppAssetPath('app://app/../package.json', distDir)).toBeNull();
      expect(resolveAppAssetPath('app://app/dir/../../package.json', distDir)).toBeNull();

      // Encoded traversal (%2e%2e)
      expect(resolveAppAssetPath('app://app/%2e%2e/package.json', distDir)).toBeNull();
      expect(resolveAppAssetPath('app://app/%252e%252e/package.json', distDir)).toBeNull();

      // Absolute paths
      expect(resolveAppAssetPath('app://app//etc/passwd', distDir)).toBeNull();
      expect(resolveAppAssetPath('app://app/C:/windows/win.ini', distDir)).toBeNull();

      // Non-app hosts
      expect(resolveAppAssetPath('app://evil.com/index.html', distDir)).toBeNull();
      expect(resolveAppAssetPath('http://app/index.html', distDir)).toBeNull();
      expect(resolveAppAssetPath('file:///etc/passwd', distDir)).toBeNull();

      // Valid paths resolve cleanly
      const valid = resolveAppAssetPath('app://app/index.html', distDir);
      expect(valid).toBe(path.join(distDir, 'index.html'));
    });

    it('enforces external-link allowlist rejecting suffix tricks, userinfo, and non-HTTPS', () => {
      // Allowed exact domains
      expect(shouldAllowWindowOpen('https://bcams.institution.edu')).toBe(true);
      expect(shouldAllowWindowOpen('https://bcams.institution.edu/portal')).toBe(true);
      expect(shouldAllowWindowOpen('https://help.bcams.institution.edu/docs')).toBe(true);
      expect(shouldAllowWindowOpen('https://support.institution.edu/tickets')).toBe(true);

      // Suffix tricks
      expect(shouldAllowWindowOpen('https://notbcams.institution.edu')).toBe(false);
      expect(shouldAllowWindowOpen('https://bcams.institution.edu.attacker.com')).toBe(false);
      expect(shouldAllowWindowOpen('https://fakehelp.bcams.institution.edu.com')).toBe(false);

      // Userinfo tricks
      expect(shouldAllowWindowOpen('https://bcams.institution.edu@attacker.com')).toBe(false);
      expect(shouldAllowWindowOpen('https://user:password@bcams.institution.edu')).toBe(false);

      // Non-HTTPS schemes
      expect(shouldAllowWindowOpen('http://bcams.institution.edu')).toBe(false);
      expect(shouldAllowWindowOpen('javascript:alert(1)')).toBe(false);
      expect(shouldAllowWindowOpen('file:///etc/passwd')).toBe(false);
      expect(shouldAllowWindowOpen('data:text/html,test')).toBe(false);
    });
  });

  describe('5. SafeStorage Main-Process Isolation (Requirement 1)', () => {
    it('strictly removes storage:encryptString and storage:decryptString from IPC allowlist', () => {
      expect(ALLOWED_IPC_CHANNELS.has('storage:encryptString')).toBe(false);
      expect(ALLOWED_IPC_CHANNELS.has('storage:decryptString')).toBe(false);
      expect(ALLOWED_IPC_CHANNELS.has('storage:isAvailable')).toBe(false);

      for (const channel of ALLOWED_IPC_CHANNELS) {
        expect(channel.startsWith('storage:')).toBe(false);
      }
    });

    it('verifies preload.js exposes zero storage functions', () => {
      const preloadPath = path.resolve(__dirname, '../../electron/preload.js');
      const preloadCode = fs.readFileSync(preloadPath, 'utf8');

      expect(preloadCode).not.toContain('storage:');
      expect(preloadCode).not.toContain('encryptString');
      expect(preloadCode).not.toContain('decryptString');
      expect(preloadCode).not.toContain('isStorageAvailable');
    });

    it('verifies SafeStorageWrapper operates only in the main process with DPAPI note', () => {
      expect(SafeStorageWrapper.WINDOWS_DPAPI_SECURITY_NOTE).toContain('DPAPI');

      const mockEngine = {
        isEncryptionAvailable: () => true,
        encryptString: (pt: string) => Buffer.from(`enc_${pt}`),
        decryptString: (buf: Buffer) => buf.toString().replace(/^enc_/, ''),
      };

      const wrapper = new SafeStorageWrapper(mockEngine);
      expect(wrapper.isAvailable()).toBe(true);
      const cipherHex = wrapper.encrypt('confidential_refresh_token');
      expect(wrapper.decrypt(cipherHex)).toBe('confidential_refresh_token');
    });
  });

  describe('6. Exhaustive IPC Channel Validation Schemas (Requirement 2)', () => {
    it('ensures every single registered IPC channel has an authoritative schema', () => {
      expect(ALLOWED_IPC_CHANNELS.size).toBeGreaterThan(0);
      for (const channel of ALLOWED_IPC_CHANNELS) {
        const schema = IPC_SCHEMAS[channel];
        expect(schema, `Registered channel "${channel}" must have a schema`).toBeDefined();
        expect(typeof schema.validate, `Schema for "${channel}" must implement validate`).toBe('function');
      }
    });

    it('rejects extra arguments on no-payload channels', () => {
      const noPayloadChannels = [
        'app:getVersion',
        'app:getPlatform',
        'app:getSystemTime',
        'window:minimize',
        'window:maximize',
        'window:close',
        'scanner:getStatus',
        'scanner:disconnect',
        'scanner:cancelCapture',
        'scanner:clear',
        'device:getInfo',
        'auth:getDeepLinkPayload',
        'auth:getAccessToken',
        'auth:refreshToken',
        'auth:clearTokens',
        'auth:hasSession',
        'db:getOutboxStatus',
        'device:getStatus',
        'device:pollStatus',
        'gate:getTerminalState',
      ];

      for (const channel of noPayloadChannels) {
        // Valid with no args
        const validRes = validateIpcPayload(channel, []);
        expect(validRes.valid, `Channel ${channel} should succeed with empty args`).toBe(true);

        // Invalid with extra args
        const invalidRes = validateIpcPayload(channel, ['unexpected_payload']);
        expect(invalidRes.valid, `Channel ${channel} must reject extra args`).toBe(false);
        expect(invalidRes.error).toContain('Channel expects no payload; extra arguments rejected.');
      }
    });

    it('fails when validating an unregistered channel', () => {
      const res = validateIpcPayload('storage:encryptString', ['foo']);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('Unauthorized IPC channel');
    });

    it('verifies device:wipe channel is completely removed from IPC and schemas (Requirement 2)', () => {
      expect(ALLOWED_IPC_CHANNELS.has('device:wipe')).toBe(false);
      expect((IPC_SCHEMAS as any)['device:wipe']).toBeUndefined();
      const res = validateIpcPayload('device:wipe', []);
      expect(res.valid).toBe(false);
      expect(res.error).toContain('Unauthorized IPC channel');
    });

    it('validates parameterized channels strictly', () => {
      expect(validateIpcPayload('scanner:connect', ['usb']).valid).toBe(true);
      expect(validateIpcPayload('scanner:connect', ['invalid_transport']).valid).toBe(false);
      expect(validateIpcPayload('scanner:connect', ['usb', 'extra']).valid).toBe(false);

      expect(validateIpcPayload('auth:storeTokens', ['access', 'refresh']).valid).toBe(true);
      expect(validateIpcPayload('auth:storeTokens', ['access']).valid).toBe(false);
      expect(validateIpcPayload('auth:storeTokens', ['', 'refresh']).valid).toBe(false);

      expect(validateIpcPayload('device:enroll', ['valid-code']).valid).toBe(true);
      expect(validateIpcPayload('device:enroll', ['']).valid).toBe(false);
    });
  });

  describe('7. Deep-Link Protocol Hardening (Requirement 7)', () => {
    it('drops email parameter and extracts only the token for activate route', () => {
      const raw = 'bcams://activate?token=abcdef1234567890&email=leaked_user@institution.edu';
      const parsed = parseDeepLink(raw);
      expect(parsed).toEqual({
        route: 'activate',
        token: 'abcdef1234567890',
      });
      expect((parsed as any).email).toBeUndefined();
    });

    it('parses activate route with only token parameter', () => {
      const raw = 'bcams://activate?token=a1b2c3d4e5f6g7h8';
      const parsed = parseDeepLink(raw);
      expect(parsed).toEqual({
        route: 'activate',
        token: 'a1b2c3d4e5f6g7h8',
      });
    });

    it('parses reset-password route', () => {
      const raw = 'bcams://reset-password?token=a1b2c3d4e5f6g7h8';
      const parsed = parseDeepLink(raw);
      expect(parsed).toEqual({
        route: 'reset-password',
        token: 'a1b2c3d4e5f6g7h8',
      });
    });

    it('rejects malformed, injected, or non-bcams links', () => {
      expect(parseDeepLink('https://bcams.institution.edu/activate')).toBeNull();
      expect(parseDeepLink('bcams://unknown-route?token=123')).toBeNull();
      expect(parseDeepLink('bcams://activate?token=short')).toBeNull();
      expect(parseDeepLink('bcams://activate?token=invalid#inject')).toBeNull();
    });
  });

  describe('8. Redacting Logger Hardening (Requirement 7)', () => {
    it('redacts URL query tokens (?token=..., ?key=..., &secret=...)', () => {
      const url1 = 'https://api.institution.edu/auth?token=eyJhbGciOiJIUzI1NiJ9.abc.def&tenant=default';
      const redacted1 = redactSensitiveData(url1);
      expect(redacted1).toContain('?token=[REDACTED]&tenant=default');
      expect(redacted1).not.toContain('eyJhbGciOiJIUzI1NiJ9');

      const url2 = 'https://api.institution.edu/sync?key=secretApiKey12345';
      const redacted2 = redactSensitiveData(url2);
      expect(redacted2).toBe('https://api.institution.edu/sync?key=[REDACTED]');
    });

    it('redacts activation codes and enrollment codes', () => {
      const str1 = 'Your code is ACT-4X9K-8821 for registration';
      expect(redactSensitiveData(str1)).toBe('Your code is [REDACTED] for registration');

      const str2 = 'Enrollment failed with activationCode="ABCD-EFGH-IJKL"';
      expect(redactSensitiveData(str2)).toContain('activationCode="[REDACTED]"');

      // Real backend Crockford Base32 activation code format (4-4-4: auth.service.ts)
      const realActivationCode = '9K3M-P47R-2W8Y';
      const str3 = `Generated activation code ${realActivationCode} for user`;
      expect(redactSensitiveData(str3)).toBe('Generated activation code [REDACTED] for user');

      // Real backend Crockford Base32 device enrollment code format (4-4-2: device-lifecycle.service.ts)
      const realEnrollmentCode = '4K7T-9W2M-PX';
      const str4 = `Device enrollment initiated with code ${realEnrollmentCode} on gate terminal`;
      expect(redactSensitiveData(str4)).toBe('Device enrollment initiated with code [REDACTED] on gate terminal');

      // Key-value formatted enrollment code
      const str5 = `enrollmentCode="${realEnrollmentCode}"`;
      expect(redactSensitiveData(str5)).toBe('enrollmentCode="[REDACTED]"');

      // Real 64-character hex invitation/reset tokens in URL query params
      const realHexToken = '4f6a7d8e901234567890abcdef1234567890abcdef1234567890abcdef123456';
      const str6 = `https://api.institution.edu/v1/auth/activate?token=${realHexToken}&tenant=default`;
      expect(redactSensitiveData(str6)).toBe('https://api.institution.edu/v1/auth/activate?token=[REDACTED]&tenant=default');
    });

    it('redacts nested object fields named with sensitive keys', () => {
      const payload = {
        meta: { requestId: 'req-123' },
        user: {
          id: 'user-001',
          credentials: {
            password: 'SuperSecretPassword',
            token: 'top-secret-token',
            pin: '1234',
          },
          biometrics: {
            minutiae: 'base64minutiaedata',
          },
          contact: {
            email: 'admin@institution.edu',
            phone: '08012345678',
          },
        },
      };

      const redactedJson = redactSensitiveData(payload);
      expect(redactedJson).not.toContain('SuperSecretPassword');
      expect(redactedJson).not.toContain('top-secret-token');
      expect(redactedJson).not.toContain('base64minutiaedata');
      expect(redactedJson).not.toContain('admin@institution.edu');
      expect(redactedJson).not.toContain('08012345678');
      expect(redactedJson).toContain('"password":"[REDACTED]"');
      expect(redactedJson).toContain('"token":"[REDACTED]"');
      expect(redactedJson).toContain('"pin":"[REDACTED]"');
      expect(redactedJson).toContain('"minutiae":"[REDACTED]"');
    });

    it('sanitizes error message and error stack traces', () => {
      const err = new Error('HTTP 401: Unauthorized request to https://api.edu/auth?token=secretTokenValue123');
      const redacted = redactSensitiveData(err);
      expect(redacted).not.toContain('secretTokenValue123');
      expect(redacted).toContain('token=[REDACTED]');
    });
  });

  describe('9. Crash Reporter Inactivity Verification (Requirement 7)', () => {
    it('verifies electron.crashReporter.start is never invoked in the codebase', () => {
      const electronDir = path.resolve(__dirname, '../../electron');
      const files = fs.readdirSync(electronDir);
      for (const file of files) {
        if (file.endsWith('.js')) {
          const content = fs.readFileSync(path.join(electronDir, file), 'utf8');
          expect(content).not.toContain('crashReporter.start');
        }
      }
    });
  });

  describe('10. Electron Service Renderer Integration', () => {
    it('provides safe deep-link fallback', async () => {
      delete (window as any).bcamsDesktop;
      expect(await getIncomingDeepLink()).toBeNull();

      (window as any).bcamsDesktop = {
        getDeepLinkPayload: vi.fn().mockResolvedValue({ route: 'activate', token: 'token123' }),
      };
      expect(await getIncomingDeepLink()).toEqual({ route: 'activate', token: 'token123' });
    });
  });
});
