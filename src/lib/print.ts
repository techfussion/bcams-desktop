/**
 * Shared Print Utility (Batch 8 E1)
 *
 * Single desktop print abstraction across all printable views:
 * - In Electron: invokes native system print dialog via IPC ('print:document') and returns real outcome.
 * - In browser/test fallback: delegates synchronously to window.open/window.print where supported.
 */

export interface PrintResult {
  success: boolean;
  cancelled?: boolean;
  reason?: string;
  method: 'electron' | 'browser' | 'blocked';
}

function getElectronPrintBridge() {
  if (typeof window === 'undefined') return null;
  return (window as any).bcamsDesktop?.print?.document ?? null;
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Failed to encode PDF for printing'));
    reader.readAsDataURL(blob);
  });
}

async function invokeElectronPrint(payload: {
  html?: string;
  pdfBase64?: string;
  title?: string;
}): Promise<PrintResult> {
  const printDoc = getElectronPrintBridge();
  if (!printDoc) {
    return { success: false, method: 'blocked', reason: 'Desktop print bridge unavailable' };
  }
  const res = await printDoc(payload);
  return {
    success: Boolean(res?.success),
    cancelled: Boolean(res?.cancelled),
    reason: res?.reason || res?.failureReason,
    method: 'electron',
  };
}

/**
 * Prints an HTML document built with safe DOM APIs (`renderToDoc` or serialized `html`).
 */
export function printDocument(
  renderToDoc: (doc: Document) => void,
  htmlString: string,
  title?: string,
): Promise<PrintResult> {
  if (getElectronPrintBridge()) {
    return invokeElectronPrint({ html: htmlString, title });
  }

  if (typeof window === 'undefined' || typeof window.open !== 'function') {
    return Promise.resolve({
      success: false,
      method: 'blocked',
      reason: 'Print preview window unavailable',
    });
  }

  const printWindow = window.open('', '_blank', 'width=800,height=600');
  if (!printWindow) {
    return Promise.resolve({
      success: false,
      method: 'blocked',
      reason: 'Print preview window was blocked',
    });
  }

  renderToDoc(printWindow.document);
  printWindow.focus();
  printWindow.print();
  return Promise.resolve({ success: true, method: 'browser' });
}

/**
 * Prints the current page view via native Electron print dialog (or window.print in browser).
 */
export function printCurrentView(title?: string): Promise<PrintResult> {
  if (getElectronPrintBridge()) {
    return invokeElectronPrint({ title });
  }

  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
    return Promise.resolve({ success: true, method: 'browser' });
  }

  return Promise.resolve({
    success: false,
    method: 'blocked',
    reason: 'Printing is unavailable in this environment',
  });
}

/**
 * Sends a server-generated PDF Blob to the native print dialog in Electron,
 * or opens/downloads in browser environments without reporting false success on cancel.
 */
export async function printPdfBlob(
  blob: Blob,
  filename: string,
  title?: string,
): Promise<PrintResult> {
  if (getElectronPrintBridge()) {
    const pdfBase64 = await blobToBase64(blob);
    return invokeElectronPrint({ pdfBase64, title: title || filename });
  }

  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' && typeof document !== 'undefined') {
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return { success: true, method: 'browser' };
  }

  return {
    success: false,
    method: 'blocked',
    reason: 'PDF print fallback unavailable',
  };
}

