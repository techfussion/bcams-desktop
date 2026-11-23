// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { copyToClipboard } from '@/lib/clipboard';

describe('Global Clipboard Utility (copyToClipboard)', () => {
  const originalBcamsDesktop = window.bcamsDesktop;
  const originalNavigatorClipboard = navigator.clipboard;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    window.bcamsDesktop = originalBcamsDesktop;
    Object.defineProperty(navigator, 'clipboard', {
      value: originalNavigatorClipboard,
      writable: true,
      configurable: true,
    });
  });

  it('delegates to native Electron IPC bridge when running in Electron desktop', async () => {
    const mockWriteText = vi.fn().mockResolvedValue({ success: true });
    window.bcamsDesktop = {
      clipboard: {
        writeText: mockWriteText,
      },
    } as any;

    const result = await copyToClipboard('TEST-CODE-1234');
    expect(result).toBe(true);
    expect(mockWriteText).toHaveBeenCalledWith('TEST-CODE-1234');
  });

  it('falls back to browser navigator.clipboard when outside Electron', async () => {
    window.bcamsDesktop = undefined;
    const mockNavWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: mockNavWrite },
      writable: true,
      configurable: true,
    });

    const result = await copyToClipboard('WEB-CODE-5678');
    expect(result).toBe(true);
    expect(mockNavWrite).toHaveBeenCalledWith('WEB-CODE-5678');
  });

  it('handles Electron IPC bridge failure gracefully without throwing', async () => {
    const mockWriteText = vi.fn().mockRejectedValue(new Error('IPC security failure'));
    window.bcamsDesktop = {
      clipboard: {
        writeText: mockWriteText,
      },
    } as any;

    const result = await copyToClipboard('FAIL-CODE');
    expect(result).toBe(false);
  });

  it('returns false when text is not a string', async () => {
    const result = await copyToClipboard(null as any);
    expect(result).toBe(false);
  });
});
