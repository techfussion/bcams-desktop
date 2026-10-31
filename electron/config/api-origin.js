/**
 * BCAMS Desktop — API Origin Configuration & Resolution
 * 
 * Defines where a packaged application resolves its backend API origin:
 * 1. Runtime environment variable: process.env.BCAMS_API_URL
 * 2. Provisioned institutional config file: <userData>/config/api-origin.json
 * 3. Packaged default: null (absent -> offline-only mode, CSP connect-src 'self' only)
 * 4. Development fallback: process.env.VITE_API_URL || 'http://localhost:8000'
 * 
 * Security constraints (Requirement 3):
 * - In packaged production builds (isPackaged === true), HTTPS is strictly required.
 *   Any insecure HTTP origin is rejected fail-closed with a SecurityError.
 * - When absent in packaged builds, resolves to null.
 * 
 * Satisfies: SR-031, SR-036, Locked Decision L7.
 */

const fs = require('fs');
const path = require('path');

/**
 * Validates and normalizes an API origin URL.
 * 
 * @param {string} rawUrl
 * @param {boolean} isPackaged
 * @returns {string} Normalized origin (e.g. 'https://api.institution.edu')
 */
function normalizeApiOrigin(rawUrl, isPackaged) {
  if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }

  const trimmed = rawUrl.trim();
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Invalid API origin URL format: "${trimmed}"`);
  }

  if (isPackaged) {
    if (parsed.protocol !== 'https:') {
      throw new Error(`SecurityError: Packaged production builds strictly require HTTPS for API origin; insecure origin rejected: "${trimmed}"`);
    }
  } else {
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`SecurityError: Unsupported API origin protocol: "${parsed.protocol}"`);
    }
  }

  return parsed.origin;
}

/**
 * Resolves the active backend API origin based on priority hierarchy.
 * 
 * @param {object} [options]
 * @param {boolean} [options.isPackaged=false]
 * @param {string} [options.configPath]
 * @param {string} [options.envUrl]
 * @param {string} [options.userDataPath]
 * @returns {string | null} Resolved origin or null if absent in packaged mode
 */
function resolveApiOrigin(options = {}) {
  const isPackaged = options.isPackaged ?? false;
  const envUrl = options.envUrl ?? process.env.BCAMS_API_URL;

  // 1. Environment variable override
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    return normalizeApiOrigin(envUrl, isPackaged);
  }

  // 2. Provisioned institutional config file
  let provisionedPath = options.configPath;
  if (!provisionedPath && options.userDataPath) {
    provisionedPath = path.join(options.userDataPath, 'config', 'api-origin.json');
  }

  if (provisionedPath && fs.existsSync(provisionedPath)) {
    try {
      const raw = fs.readFileSync(provisionedPath, 'utf8');
      const parsed = JSON.parse(raw);
      const urlCandidate = parsed.apiUrl || parsed.apiOrigin || parsed.url;
      if (urlCandidate) {
        return normalizeApiOrigin(urlCandidate, isPackaged);
      }
    } catch (err) {
      if (err.name === 'Error' && err.message.startsWith('SecurityError')) {
        throw err;
      }
      // Malformed json fallback
      console.warn(`[API Origin] Failed to parse provisioned config at ${provisionedPath}: ${err.message}`);
    }
  }

  // 3. Fallback when absent:
  // - In packaged mode: null (offline-only mode)
  // - In unpackaged/dev mode: local dev server
  if (isPackaged) {
    return null;
  }

  const devUrl = process.env.VITE_API_URL || 'http://localhost:8000';
  return normalizeApiOrigin(devUrl, false);
}

module.exports = {
  resolveApiOrigin,
  normalizeApiOrigin,
};
