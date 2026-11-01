/**
 * BCAMS Desktop — API Origin Configuration & Resolution
 * 
 * Defines where a packaged application resolves its backend API origin:
 * 1. In packaged builds (isPackaged === true):
 *    - Environment variables (BCAMS_API_URL, VITE_API_URL) are STRICTLY IGNORED (env override only when !isPackaged).
 *    - Reads provisioned machine-level admin-writable file:
 *      * Windows: %ProgramData%\BCAMS\api-origin.json
 *      * macOS:   /Library/Application Support/BCAMS/api-origin.json (or /etc/bcams/api-origin.json)
 *      * Linux:   /etc/bcams/api-origin.json
 *    - If machine-level file is absent, reads build-time constant (BUILD_TIME_API_ORIGIN).
 *    - If both are absent, resolves to null (offline-only mode, CSP connect-src 'self' only).
 *    - HTTPS is strictly required: any insecure HTTP origin is rejected fail-closed with SecurityError.
 *    - Zero VITE_API_URL fallback in packaged mode.
 * 
 * 2. In unpackaged/development builds (isPackaged === false):
 *    - Environment variable override: process.env.BCAMS_API_URL
 *    - Provisioned config file: options.configPath
 *    - Development fallback: process.env.VITE_API_URL || DEFAULT_DEV_API_ORIGIN (http://localhost:3000)
 * 
 * Satisfies: SR-031, SR-036, Locked Decision L7.
 */

const fs = require('fs');
const path = require('path');
const { DEFAULT_DEV_API_ORIGIN } = require('./api-origin.constants');

// Optional build-time constant injected during packaging
const BUILD_TIME_API_ORIGIN = null;

/**
 * Returns the standard machine-level admin-writable config path for the current OS.
 * @returns {string}
 */
function getMachineProvisionedConfigPath() {
  if (process.platform === 'win32') {
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    return path.join(programData, 'BCAMS', 'api-origin.json');
  }
  if (process.platform === 'darwin') {
    return '/Library/Application Support/BCAMS/api-origin.json';
  }
  return '/etc/bcams/api-origin.json';
}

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
 * Reads and parses an API origin candidate from a JSON file.
 * @param {string} filePath
 * @param {boolean} isPackaged
 * @returns {string | null}
 */
function readOriginFromFile(filePath, isPackaged) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    const candidate = parsed.apiUrl || parsed.apiOrigin || parsed.url;
    if (candidate) {
      return normalizeApiOrigin(candidate, isPackaged);
    }
  } catch (err) {
    if (err.name === 'Error' && err.message.startsWith('SecurityError')) {
      throw err;
    }
    console.warn(`[API Origin] Failed to parse config file at ${filePath}: ${err.message}`);
  }
  return null;
}

/**
 * Resolves the active backend API origin based on priority hierarchy.
 * 
 * @param {object} [options]
 * @param {boolean} [options.isPackaged=false]
 * @param {string} [options.configPath]
 * @param {string} [options.envUrl]
 * @param {string} [options.buildTimeConstant]
 * @returns {string | null} Resolved origin or null if absent in packaged mode
 */
function resolveApiOrigin(options = {}) {
  const isPackaged = options.isPackaged ?? false;

  if (isPackaged) {
    // 1. Packaged: strictly ignore environment variables (env override only when !isPackaged)
    // 2. Read provisioned machine-level admin-writable file (or explicit configPath)
    const provisionedPath = options.configPath || getMachineProvisionedConfigPath();
    const fromFile = readOriginFromFile(provisionedPath, true);
    if (fromFile) {
      return fromFile;
    }

    // Secondary fallback on unix-like systems (/etc/bcams/api-origin.json)
    if (!options.configPath && process.platform === 'darwin') {
      const unixFallback = '/etc/bcams/api-origin.json';
      const fromUnix = readOriginFromFile(unixFallback, true);
      if (fromUnix) return fromUnix;
    }

    // 3. Read build-time constant if present
    const buildConstant = options.buildTimeConstant ?? BUILD_TIME_API_ORIGIN;
    if (buildConstant) {
      return normalizeApiOrigin(buildConstant, true);
    }

    // 4. Absent in packaged mode: resolves to null (enabling offline mode; NO VITE_API_URL fallback)
    return null;
  }

  // --- Development / Unpackaged Mode (!isPackaged) ---
  const envUrl = options.envUrl ?? process.env.BCAMS_API_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    return normalizeApiOrigin(envUrl, false);
  }

  if (options.configPath) {
    const fromFile = readOriginFromFile(options.configPath, false);
    if (fromFile) return fromFile;
  }

  const devFallback = process.env.VITE_API_URL || DEFAULT_DEV_API_ORIGIN;
  return normalizeApiOrigin(devFallback, false);
}

module.exports = {
  DEFAULT_DEV_API_ORIGIN,
  resolveApiOrigin,
  normalizeApiOrigin,
  getMachineProvisionedConfigPath,
};
