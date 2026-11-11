/**
 * BCAMS Desktop — Automated Design Conformance Test Suite
 *
 * Enforces the strict design system rules established at baseline commit 27f5c72:
 * 1. ZERO dark-theme surfaces (bg-slate-900, bg-slate-950, bg-gray-900, bg-black on pages/cards).
 * 2. ZERO dark: variant classes.
 * 3. ZERO unauthorized hardcoded hex colors or arbitrary rgb() values.
 *    (Only approved 27f5c72 precedents like bg-[#0F172A] on login brand panel and bg-[#FAFBFC] on auth pages).
 * 4. Printable surfaces must use @media print utilities with high contrast (text-black).
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(__dirname, '..');

// Target files modified or added in auth & admin workflows
const TARGET_FILES = [
  'pages/auth/login.tsx',
  'pages/auth/activate.tsx',
  'pages/auth/redeem.tsx',
  'pages/admin/access-codes.tsx',
  'pages/admin/accounts.tsx',
  'components/auth/issue-code-dialog.tsx',
  'components/auth/step-up-modal.tsx',
  'components/auth/mfa-enrollment-modal.tsx',
  'components/auth/idle-lock-modal.tsx',
];

// Allow-listed tokens and hex values existing at baseline 27f5c72
const ALLOWED_HEX = [
  '#0F172A', // Login left brand panel
  '#FAFBFC', // Auth page background
];

describe('Design Conformance: Light Theme & Design System Enforcement', () => {
  TARGET_FILES.forEach((relPath) => {
    const fullPath = path.join(SRC_ROOT, relPath);

    it(`conforms to design system rules: ${relPath}`, () => {
      expect(fs.existsSync(fullPath)).toBe(true);
      const content = fs.readFileSync(fullPath, 'utf8');

      // 1. Check for prohibited dark theme surface classes
      const prohibitedDarkClasses = [
        /\bbg-slate-900\b/,
        /\bbg-slate-950\b/,
        /\bbg-gray-900\b/,
        /\bbg-gray-950\b/,
        /\bbg-zinc-900\b/,
        /\bbg-zinc-950\b/,
        /\bbg-neutral-900\b/,
        /\bbg-neutral-950\b/,
        /\bborder-slate-800\b/,
        /\bborder-slate-700\b/,
        /\bdark:/,
      ];

      for (const pattern of prohibitedDarkClasses) {
        const match = content.match(pattern);
        expect(
          match,
          `Found prohibited dark theme pattern "${pattern}" in ${relPath}`
        ).toBeNull();
      }

      // 2. Prohibit bg-black except as backdrop overlay (bg-black/...)
      const lines = content.split('\n');
      lines.forEach((line, lineIdx) => {
        // Strip print-only styles or comments
        if (line.includes('print:') || line.trim().startsWith('*') || line.trim().startsWith('//')) {
          return;
        }

        // bg-black check: allowed only with opacity modifier (e.g. bg-black/60)
        const bgBlackMatch = line.match(/\bbg-black\b(?!\/)/);
        expect(
          bgBlackMatch,
          `Direct solid "bg-black" is prohibited at ${relPath}:${lineIdx + 1}: ${line.trim()}`
        ).toBeNull();

        // 3. Prohibit arbitrary hex colors outside allow-list
        const hexMatches = line.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
        for (const hex of hexMatches) {
          const isAllowed = ALLOWED_HEX.some((allowed) => allowed.toLowerCase() === hex.toLowerCase());
          expect(
            isAllowed,
            `Unauthorized hardcoded hex color "${hex}" found at ${relPath}:${lineIdx + 1}`
          ).toBe(true);
        }

        // 4. Prohibit arbitrary rgb() / rgba() in className
        const rgbInClassMatch = line.match(/class(Name)?=["'][^"']*\brgba?\([^"']+\)[^"']*["']/);
        expect(
          rgbInClassMatch,
          `Arbitrary rgb/rgba colors prohibited in className at ${relPath}:${lineIdx + 1}`
        ).toBeNull();
      });
    });
  });
});
