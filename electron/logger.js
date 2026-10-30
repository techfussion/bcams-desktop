/**
 * BCAMS Desktop — Redacting Logger
 * 
 * Sanitizes tokens, passwords, biometric minutiae, and personal identifiers (PII)
 * before emitting to stdout, files, or crash reporting.
 * 
 * Satisfies: SR-031, Locked Decision L7.
 */

/**
 * Redacts sensitive credentials, biometric templates, and personal identifiers.
 * 
 * @param {any} input
 * @returns {string} Sanitized string
 */
function redactSensitiveData(input) {
  if (typeof input !== 'string') {
    if (typeof input === 'object' && input !== null) {
      try {
        input = JSON.stringify(input);
      } catch {
        return '[Unserializable Object]';
      }
    } else {
      input = String(input);
    }
  }

  let sanitized = input;

  // 1. Bearer JWT tokens: Bearer <base64url>.<base64url>.<base64url>
  sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi, 'Bearer [REDACTED]');
  sanitized = sanitized.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED]');

  // 2. Passwords / Secrets
  sanitized = sanitized.replace(
    /(password|passwd|secret|apiKey|api_key|token)(["'\s:=]+)(["']?[^"',\s}]+["']?)/gi,
    '$1$2"[REDACTED]"'
  );

  // 3. Biometric templates, minutiae, probe hashes
  sanitized = sanitized.replace(
    /(minutiae|probeHash|template|biometricData)(["'\s:=]+)(["']?[^"',\s}]+["']?)/gi,
    '$1$2"[REDACTED]"'
  );

  // 4. Phone numbers (+234 international format or Nigerian 11-digit mobile)
  sanitized = sanitized.replace(/(\+?234[0-9]{10}|0[789][01][0-9]{8})/g, '[REDACTED]');

  // 5. Emails
  sanitized = sanitized.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED]');

  // 6. National Identification Number (NIN: 11 consecutive digits)
  sanitized = sanitized.replace(/\b\d{11}\b/g, '[REDACTED]');

  return sanitized;
}

/**
 * Creates a redacting console wrapper.
 * 
 * @param {Console} [baseLogger=console]
 */
function createRedactingLogger(baseLogger = console) {
  const sanitizeArgs = (args) => args.map((arg) => (typeof arg === 'string' ? redactSensitiveData(arg) : (typeof arg === 'object' && arg !== null ? redactSensitiveData(JSON.stringify(arg)) : arg)));

  return {
    info: (...args) => baseLogger.info(...sanitizeArgs(args)),
    warn: (...args) => baseLogger.warn(...sanitizeArgs(args)),
    error: (...args) => baseLogger.error(...sanitizeArgs(args)),
    debug: (...args) => (baseLogger.debug || baseLogger.info)(...sanitizeArgs(args)),
    redact: redactSensitiveData,
  };
}

module.exports = {
  redactSensitiveData,
  createRedactingLogger,
};

