// @vitest-environment jsdom
/**
 * printTable HTML escaping (C2.4, surfaced by the no-unsanitized lint rule).
 *
 * Cell values come from server data (names, course titles). They must be
 * rendered as text in the print document, never as markup.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { printTable, buildPrintDocument } from '@/domain/export-utils';

const PAYLOAD = '<img src=x onerror="alert(1)">';

describe('printTable escaping', () => {
  afterEach(() => vi.restoreAllMocks());

  it('escapes HTML in title, headers, cells and metadata', () => {
    const html = buildPrintDocument(
      `Report ${PAYLOAD}`,
      [{ name: PAYLOAD }],
      [{ header: `Name ${PAYLOAD}`, accessor: (r: { name: string }) => r.name }],
      { institution: PAYLOAD, date: PAYLOAD, generatedBy: PAYLOAD },
    );

    // No live element: angle brackets in text nodes are entity-encoded.
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror="alert(1)"&gt;');
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    expect(parsed.querySelector('img')).toBeNull();
    expect(parsed.querySelector('td')?.textContent).toBe(PAYLOAD);
  });

  it('writes the escaped document into the print window via DOM text, not document.write', () => {
    const doc = document.implementation.createHTMLDocument('print');
    const fakeWindow = { document: doc, print: vi.fn(), focus: vi.fn() } as unknown as Window;
    vi.spyOn(window, 'open').mockReturnValue(fakeWindow);
    const writeSpy = vi.spyOn(doc, 'write');

    printTable('T', [{ name: PAYLOAD }], [{ header: 'Name', accessor: (r: { name: string }) => r.name }]);

    expect(writeSpy).not.toHaveBeenCalled();
    expect(doc.querySelector('img')).toBeNull();
    expect(doc.querySelector('td')?.textContent).toBe(PAYLOAD);
    expect(fakeWindow.print).toHaveBeenCalledTimes(1);
  });
});
