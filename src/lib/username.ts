/**
 * Shared username display helper (Batch 6 C4).
 *
 * Ensures institutional usernames (matric number, lecturer ID, staff ID) always
 * render in canonical slash uppercase form (e.g. "22/NSC/1012", never "22_nsc_1012"),
 * while Super Administrator accounts keep their chosen usernames unchanged.
 */

const LEGACY_SLASH_UNDERSCORE_RE = /^[a-z0-9]+(?:_[a-z0-9]+){1,4}(?:-[0-9]+)?$/i;

export function canonicalizeInstitutionalIdentifier(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/\s+/g, '')
    .replace(/\/+/g, '/')
    .toUpperCase();
}

export function formatDisplayUsername(
  username?: string | null,
  identifier?: string | null,
  role?: string | null,
): string {
  const raw = (username || '').trim();
  if (!raw) {
    return identifier ? canonicalizeInstitutionalIdentifier(identifier) : '';
  }

  const upperRole = role?.toUpperCase();
  if (upperRole === 'SUPER_ADMINISTRATOR' || upperRole === 'SUPER_ADMIN') {
    return raw;
  }

  const trimmedId = identifier?.trim();
  if (trimmedId) {
    const canonicalId = canonicalizeInstitutionalIdentifier(trimmedId);
    const idNormalized = canonicalId.replace(/[^A-Z0-9]/g, '');
    const rawNormalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (rawNormalized === idNormalized) {
      return canonicalId;
    }
    if (rawNormalized.startsWith(idNormalized) && /[-_]\d+$/.test(raw)) {
      const suffixMatch = raw.match(/[-_](\d+)$/);
      return `${canonicalId}-${suffixMatch![1]}`;
    }
  }

  if (raw.includes('/')) {
    return canonicalizeInstitutionalIdentifier(raw);
  }

  if (
    !raw.toLowerCase().endsWith('_dev') &&
    LEGACY_SLASH_UNDERSCORE_RE.test(raw) &&
    raw.includes('_') &&
    /[0-9]/.test(raw)
  ) {
    return raw.replace(/_/g, '/').toUpperCase();
  }

  return raw;
}

