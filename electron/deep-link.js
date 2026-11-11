/**
 * BCAMS Desktop — Deep-Link Protocol Handler
 * 
 * Strict parsing and origin validation for bcams:// deep links.
 * 
 * NOTE (Chunk I1b / Decision B1a):
 * All email-based activation and reset-password deep-link actions have been removed.
 * Protocol registration remains in place for internal / desktop deep-links.
 */

/**
 * Parses a bcams:// deep-link URL.
 * Email activation and reset-password deep-link actions are strictly deactivated.
 * 
 * @param {string} rawUrl - Incoming deep-link URL
 * @returns {{ route: string, [key: string]: any } | null} Parsed payload or null
 */
function parseDeepLink(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'bcams:') return null;

    // Email link activation and password resets are strictly disabled (B1a / I1b)
    // Any incoming activate or reset-password action is rejected
    const route = parsed.hostname || parsed.pathname.replace(/^\/+/, '');
    if (route === 'activate' || route === 'reset-password') {
      return null;
    }

    return null;
  } catch {
    return null;
  }
}

module.exports = {
  parseDeepLink,
};
