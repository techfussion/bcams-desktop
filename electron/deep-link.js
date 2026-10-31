/**
 * BCAMS Desktop — Deep-Link Protocol Handler
 * 
 * Strict parsing and origin validation for bcams:// deep links.
 * Used for account activation and password resets (C2.4).
 * 
 * SECURITY NOTICE:
 * The email parameter is strictly dropped from activation deep links to prevent
 * PII exposure in browser histories, logs, and query strings. Backend activation
 * only requires the cryptographically secure invitation token.
 */

const TOKEN_REGEX = /^[a-zA-Z0-9_-]{16,128}$/;

/**
 * Strictly parses a bcams:// deep-link URL.
 * 
 * Supported patterns:
 * - bcams://activate?token=<token>
 * - bcams://reset-password?token=<token>
 * 
 * @param {string} rawUrl - Incoming deep-link URL
 * @returns {{ route: string, token: string } | null} Parsed payload or null if invalid
 */
function parseDeepLink(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'bcams:') return null;

    // Electron and Chromium may parse bcams://activate as hostname='activate' or pathname='//activate'
    const route = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
    const searchParams = parsed.searchParams;

    if (route === 'activate') {
      const token = searchParams.get('token');

      if (!token || !TOKEN_REGEX.test(token)) return null;

      return {
        route: 'activate',
        token,
      };
    }

    if (route === 'reset-password') {
      const token = searchParams.get('token');

      if (!token || !TOKEN_REGEX.test(token)) return null;

      return {
        route: 'reset-password',
        token,
      };
    }

    return null;
  } catch {
    return null;
  }
}

module.exports = {
  parseDeepLink,
};
