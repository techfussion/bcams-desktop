/**
 * BCAMS Desktop — Redacting Logger
 * 
 * Sanitizes tokens, passwords, biometric minutiae, URL query parameters,
 * activation codes, error stacks, and personal identifiers (PII) before emitting
 * to stdout, files, or telemetry.
 * 
 * Satisfies: SR-031, Locked Decision L7.
 */

const SENSITIVE_KEY_REGEX = /^(?:password|passwd|secret|token|apiKey|api_key|access_token|accessToken|refresh_token|refreshToken|key|pin|credential|hash|salt|minutiae|probeHash|template|biometric|biometricData|auth|authorization|cookie|session|activationCode|activation_code|enrollmentCode|enrollment_code)$/i;

/**
 * Deep-sanitizes nested object properties matching sensitive key names.
 * 
 * @param {any} obj
 * @param {Set<any>} [visited]
 * @returns {any} Sanitized clone
 */
function sanitizeNestedObject(obj, visited = new Set()) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }

  if (visited.has(obj)) {
    return '[Circular]';
  }
  visited.add(obj);

  if (Array.isArray(obj)) {
    return obj.map((item) => sanitizeNestedObject(item, visited));
  }

  const result = {};
  for (const [key, value] of Object.entries(obj)) {
    if (SENSITIVE_KEY_REGEX.test(key)) {
      result[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      result[key] = sanitizeNestedObject(value, visited);
    } else if (typeof value === 'string') {
      result[key] = redactString(value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Redacts sensitive credentials, biometric templates, and PII from a string.
 * 
 * @param {string} text
 * @returns {string}
 */
function redactString(text) {
  if (typeof text !== 'string') return String(text);

  let sanitized = text;

  // 1. URL query parameters (?token=..., &token=..., ?key=..., &secret=..., ?activationCode=...)
  sanitized = sanitized.replace(
    /([?&](?:token|key|secret|apiKey|api_key|accessToken|access_token|refreshToken|refresh_token|code|activationCode|activation_code|enrollmentCode|enrollment_code)=)([^&#\s]+)/gi,
    '$1[REDACTED]'
  );

  // 2. Bearer JWT tokens: Bearer <base64url>.<base64url>.<base64url>
  sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/gi, 'Bearer [REDACTED]');
  sanitized = sanitized.replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[REDACTED]');

  // 3. Key-value credentials & secrets (JSON, assignment syntax — excludes already redacted or query tokens)
  sanitized = sanitized.replace(
    /(["']?(?:password|passwd|secret|apiKey|api_key|token|access_token|accessToken|refresh_token|refreshToken|credential|pin)["']?\s*[:=]\s*)(["']?(?!\[REDACTED\])[^"',\s&}]+["']?)/gi,
    '$1"[REDACTED]"'
  );

  // 4. Biometric templates, minutiae, probe hashes
  sanitized = sanitized.replace(
    /(["']?(?:minutiae|probeHash|template|biometricData)["']?\s*[:=]\s*)(["']?(?!\[REDACTED\])[^"',\s&}]+["']?)/gi,
    '$1"[REDACTED]"'
  );

  // 5. Activation codes and enrollment codes (e.g. Crockford 4-4-4 activation codes, 4-4-2 device enrollment codes, or legacy ACT- prefix)
  sanitized = sanitized.replace(
    /(["']?(?:activationCode|activation_code|enrollmentCode|enrollment_code|authCode|auth_code)["']?\s*[:=]\s*)(["']?(?!\[REDACTED\])[^"',\s&}]+["']?)/gi,
    '$1"[REDACTED]"'
  );
  sanitized = sanitized.replace(/\b(?:ACT-[0-9A-Z]{4}-[0-9A-Z]{4}|[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{2,4})\b/g, '[REDACTED]');

  // 6. Phone numbers (+234 international format or Nigerian 11-digit mobile)
  sanitized = sanitized.replace(/(\+?234[0-9]{10}|0[789][01][0-9]{8})/g, '[REDACTED]');

  // 7. Emails
  sanitized = sanitized.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED]');

  // 8. National Identification Number (NIN: 11 consecutive digits)
  sanitized = sanitized.replace(/\b\d{11}\b/g, '[REDACTED]');

  return sanitized;
}

/**
 * Redacts sensitive credentials, biometric templates, and personal identifiers.
 * Handles strings, Errors (with stack sanitization), and nested objects.
 * 
 * @param {any} input
 * @returns {string} Sanitized string representation
 */
function redactSensitiveData(input) {
  if (input === null || input === undefined) {
    return String(input);
  }

  // Handle Error instances: sanitize message and full stack trace
  if (input instanceof Error) {
    const sanitizedMsg = redactString(input.message || '');
    const sanitizedStack = input.stack ? redactString(input.stack) : sanitizedMsg;
    return sanitizedStack;
  }

  // Handle plain objects and arrays with deep key-value inspection
  if (typeof input === 'object') {
    try {
      const sanitizedObj = sanitizeNestedObject(input);
      return JSON.stringify(sanitizedObj);
    } catch {
      return '[Unserializable Object]';
    }
  }

  return redactString(String(input));
}

/**
 * Creates a redacting console wrapper.
 * 
 * @param {Console} [baseLogger=console]
 */
function createRedactingLogger(baseLogger = console) {
  const sanitizeArg = (arg) => {
    if (arg instanceof Error) {
      return redactSensitiveData(arg);
    }
    if (typeof arg === 'object' && arg !== null) {
      try {
        return sanitizeNestedObject(arg);
      } catch {
        return '[Unserializable Object]';
      }
    }
    if (typeof arg === 'string') {
      return redactString(arg);
    }
    return arg;
  };

  const sanitizeArgs = (args) => args.map(sanitizeArg);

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
