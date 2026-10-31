import { describe, it, expect } from 'vitest';
import {
  verifyKeyRotationNotice,
  applyKeyRotation,
  type DualSignedKeyRotationNotice,
} from '../src/lease/key-rotation';
import { FakeCrypto } from '../src/harness/fake-crypto';
import { FakeKeyStore } from '../src/harness/fake-keystore';
import { canonicalJson } from '../src/canonical';

describe('Zero-Downtime Server Pinned Key Rotation Protocol (C2.R1 / L13)', () => {
  const crypto = new FakeCrypto();
  const oldServerKey = 'mock-server-public-key';
  const newServerKey = 'mock-new-successor-server-public-key-2027';

  it('verifies and applies valid dual-signed server key rotation notice', async () => {
    const keyStore = new FakeKeyStore('DEV-01', 'dev-priv', 'dev-pub', oldServerKey);

    const notice = {
      previousPublicKey: oldServerKey,
      newPublicKey: newServerKey,
      effectiveAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2027-11-01T00:00:00.000Z',
      rotationNonce: 'nonce-rotation-998877',
    };

    const canonical = canonicalJson(notice);
    const oldSig = await crypto.signP256(canonical, 'mock-server-private-key');
    const newSig = await crypto.signP256(canonical, 'mock-new-successor-server-private-key-2027');

    const pkg: DualSignedKeyRotationNotice = {
      notice,
      oldKeySignature: oldSig,
      newKeySignature: newSig,
    };

    // 1. Verify notice
    const result = await verifyKeyRotationNotice(pkg, oldServerKey, crypto);
    expect(result.valid).toBe(true);

    // 2. Apply rotation
    const applyResult = await applyKeyRotation(pkg, keyStore, crypto);
    expect(applyResult.success).toBe(true);
    expect(applyResult.newPinnedKey).toBe(newServerKey);

    // 3. KeyStore now reflects new pinned key
    expect(await keyStore.getServerPinnedPublicKey()).toBe(newServerKey);
  });

  it('rejects rotation notice if previousPublicKey does not match current pinned key', async () => {
    const keyStore = new FakeKeyStore('DEV-01', 'dev-priv', 'dev-pub', oldServerKey);

    const notice = {
      previousPublicKey: 'some-other-unrelated-key',
      newPublicKey: newServerKey,
      effectiveAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2027-11-01T00:00:00.000Z',
      rotationNonce: 'nonce-rotation-112233',
    };

    const pkg: DualSignedKeyRotationNotice = {
      notice,
      oldKeySignature: 'sig-old',
      newKeySignature: 'sig-new',
    };

    const result = await verifyKeyRotationNotice(pkg, oldServerKey, crypto);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('does not match client current pinned key');
  });

  it('rejects rotation notice if old key signature is invalid', async () => {
    const notice = {
      previousPublicKey: oldServerKey,
      newPublicKey: newServerKey,
      effectiveAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2027-11-01T00:00:00.000Z',
      rotationNonce: 'nonce-rotation-445566',
    };

    const canonical = canonicalJson(notice);
    const newSig = await crypto.signP256(canonical, 'mock-new-successor-server-private-key-2027');

    const pkg: DualSignedKeyRotationNotice = {
      notice,
      oldKeySignature: 'tampered-or-invalid-old-signature',
      newKeySignature: newSig,
    };

    const result = await verifyKeyRotationNotice(pkg, oldServerKey, crypto);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('Invalid signature from previous server key');
  });

  it('rejects rotation notice if successor key signature is invalid', async () => {
    const notice = {
      previousPublicKey: oldServerKey,
      newPublicKey: newServerKey,
      effectiveAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2027-11-01T00:00:00.000Z',
      rotationNonce: 'nonce-rotation-778899',
    };

    const canonical = canonicalJson(notice);
    const oldSig = await crypto.signP256(canonical, 'mock-server-private-key');

    const pkg: DualSignedKeyRotationNotice = {
      notice,
      oldKeySignature: oldSig,
      newKeySignature: 'tampered-successor-signature',
    };

    const result = await verifyKeyRotationNotice(pkg, oldServerKey, crypto);
    expect(result.valid).toBe(false);
    expect(result.reason).toContain('Invalid signature from successor server key');
  });
});
