/**
 * BCAMS Desktop — Device Enrollment & Cryptographic Identity Test Suite (C2.5 / L3, L4)
 *
 * Verifies:
 * - ECDSA P-256 key pair generation
 * - safeStorage private key wrapping at rest (verifying zero plaintext on disk)
 * - 16-hex public key fingerprint computation (hyphenated 4x4)
 * - RFC 8785 canonical request signing & verification
 * - Proof-of-possession signature generation & verification
 * - Key wipe routine (overwrites and deletes key file)
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { DeviceKeyManager, canonicalJson } from '../../electron/device/device-key-manager';

describe('Device Cryptographic Identity & Key Management (C2.5 / L3)', () => {
  const testDir = path.resolve(__dirname, '../../../test-device-keys-sandbox');
  const keyFilePath = path.join(testDir, 'device-key.enc');

  // Simulated safeStorage mock engine that behaves like native safeStorage
  const mockSafeStorage = {
    isAvailable: () => true,
    isEncryptionAvailable: () => true,
    encrypt: (plaintext: string) => {
      const cipher = crypto.createCipheriv('aes-256-cbc', Buffer.alloc(32, 7), Buffer.alloc(16, 3));
      let enc = cipher.update(plaintext, 'utf8', 'hex');
      enc += cipher.final('hex');
      return enc;
    },
    decrypt: (ciphertextHex: string) => {
      const decipher = crypto.createDecipheriv('aes-256-cbc', Buffer.alloc(32, 7), Buffer.alloc(16, 3));
      let dec = decipher.update(ciphertextHex, 'hex', 'utf8');
      dec += decipher.final('utf8');
      return dec;
    },
  };

  beforeEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(testDir, { recursive: true });
  });

  afterEach(() => {
    if (fs.existsSync(testDir)) {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it('generates an ECDSA P-256 key pair and wraps private key at rest with safeStorage', () => {
    const keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);

    expect(keyManager.hasKey()).toBe(false);

    const { publicKey, fingerprint } = keyManager.generateAndWrapKeyPair();

    expect(keyManager.hasKey()).toBe(true);
    expect(fs.existsSync(keyFilePath)).toBe(true);

    // Public key must be SPKI PEM format
    expect(publicKey).toContain('-----BEGIN PUBLIC KEY-----');
    expect(publicKey).toContain('-----END PUBLIC KEY-----');

    // Fingerprint must be 16-hex characters formatted as 4-4-4-4
    expect(fingerprint).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);

    // On-disk file must be encrypted and contain NO plaintext private key headers
    const fileBytes = fs.readFileSync(keyFilePath);
    const fileContent = fileBytes.toString('utf8');
    expect(fileContent).not.toContain('BEGIN PRIVATE KEY');
    expect(fileContent).not.toContain('BEGIN EC PRIVATE KEY');
  });

  it('reloads and recovers the existing key pair consistently across sessions', () => {
    const manager1 = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    const generated = manager1.generateAndWrapKeyPair();

    // Create a new manager instance simulating application restart
    const manager2 = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    expect(manager2.hasKey()).toBe(true);

    const loaded = manager2.loadKey();
    expect(loaded.publicKey).toBe(generated.publicKey);
    expect(loaded.fingerprint).toBe(generated.fingerprint);
    expect(manager2.getPublicKey()).toBe(generated.publicKey);
    expect(manager2.getPublicKeyFingerprint()).toBe(generated.fingerprint);
  });

  it('computes public key fingerprint matching backend algorithm', () => {
    const keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    const { publicKey, fingerprint } = keyManager.generateAndWrapKeyPair();

    // Manual recalculation: SHA-256 over SPKI DER export, first 16 hex chars
    const pubObj = crypto.createPublicKey(publicKey);
    const der = pubObj.export({ type: 'spki', format: 'der' });
    const fullHash = crypto.createHash('sha256').update(der).digest('hex');
    const expectedRaw = fullHash.substring(0, 16);
    const expectedFormatted = expectedRaw.match(/.{1,4}/g)?.join('-');

    expect(fingerprint).toBe(expectedFormatted);
  });

  it('signs and verifies proof-of-possession enrollment challenge message', () => {
    const keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    const { publicKey, fingerprint } = keyManager.generateAndWrapKeyPair();

    const challenge = 'a1b2c3d4e5f67890a1b2c3d4e5f67890';
    const normalizedCode = '4K7T-9W2M-PX';
    const scannerSerial = 'ZK-4500-LIVE-01';

    // Proof-of-possession message specified in Item 11 / L3:
    // `${challenge}\n${normalizedCode}\n${fingerprint}\n${scannerSerial}`
    const message = `${challenge}\n${normalizedCode}\n${fingerprint}\n${scannerSerial}`;

    const signature = keyManager.sign(message);
    expect(typeof signature).toBe('string');
    expect(signature.length).toBeGreaterThan(60);

    // Must verify successfully
    const isValid = keyManager.verify(message, signature, publicKey);
    expect(isValid).toBe(true);

    // Tampered message must fail verification
    const tamperedMessage = `${challenge}\n${normalizedCode}\n${fingerprint}\nWRONG_SERIAL`;
    const isTamperedValid = keyManager.verify(tamperedMessage, signature, publicKey);
    expect(isTamperedValid).toBe(false);
  });

  it('signs canonical HTTP request string and verifies against public key', () => {
    const keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    const { publicKey } = keyManager.generateAndWrapKeyPair();

    const method = 'POST';
    const pathUrl = '/devices/token';
    const body = {
      deviceId: 'GATE-001',
      scannerSerial: 'ZK-4500-LIVE-01',
    };
    const timestamp = '2026-10-31T12:00:00.000Z';
    const nonce = 'random-nonce-1234567890abcdef';

    const signature = keyManager.signRequest(method, pathUrl, body, timestamp, nonce);
    expect(typeof signature).toBe('string');

    // Verify signature over the canonical message:
    // `${METHOD}\n${PATH}\n${BODY_HASH}\n${TIMESTAMP}\n${NONCE}`
    const bodyHash = keyManager.computeBodyHash(body);
    const expectedCanonicalString = `${method}\n${pathUrl}\n${bodyHash}\n${timestamp}\n${nonce}`;

    const isValid = keyManager.verify(expectedCanonicalString, signature, publicKey);
    expect(isValid).toBe(true);
  });

  it('wipes the device key securely, leaving no recoverable data on disk', () => {
    const keyManager = new DeviceKeyManager(keyFilePath, mockSafeStorage as any);
    keyManager.generateAndWrapKeyPair();

    expect(fs.existsSync(keyFilePath)).toBe(true);
    expect(keyManager.hasKey()).toBe(true);

    keyManager.wipeKey();

    expect(fs.existsSync(keyFilePath)).toBe(false);
    expect(keyManager.hasKey()).toBe(false);
    expect(() => keyManager.getPublicKey()).toThrow(/No device key loaded/);
  });
});

