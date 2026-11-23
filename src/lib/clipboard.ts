/**
 * BCAMS Desktop — Centralized Clipboard Utility
 *
 * Provides a reliable, secure clipboard copy mechanism with native Electron IPC priority
 * and browser Async Clipboard API fallback.
 */

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof text !== 'string') return false;

  try {
    // 1. Prefer native Electron IPC bridge if running in Desktop Electron context
    if (typeof window !== 'undefined' && window.bcamsDesktop?.clipboard?.writeText) {
      const res = await window.bcamsDesktop.clipboard.writeText(text);
      return Boolean(res?.success);
    }

    // 2. Fallback to standard Web Async Clipboard API (for Web / Vitest browser environments)
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }

    return false;
  } catch (err) {
    console.error('Failed to copy text to clipboard:', err);
    return false;
  }
}

