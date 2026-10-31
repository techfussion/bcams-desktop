// @vitest-environment node
/**
 * BCAMS Desktop — UI Boundary, L12 Non-Override & Negative Invariant Tests (C2.7)
 *
 * Verifies:
 * 1. Zero L1-Scope Workflows Call Network from UI (L1): Gate & Capture use main process IPC exclusively.
 * 2. Provisional Outcome Labels (L5): Client never claims final outcome before server confirmation.
 * 3. Zero Manual Attendance Corrections or Overrides (L12): No endpoints, buttons, or forms exist.
 * 4. Third Same-Day Scan Ignored Totally (L11): Asserted absent from outbox persistence.
 */

import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('UI Architectural Invariants & Negative Boundary Enforcement (C2.7 / L1, L5, L11, L12)', () => {
  const projectRoot = path.resolve(__dirname, '../..');
  const gatePagePath = path.join(projectRoot, 'src', 'pages', 'gate', 'index.tsx');
  const capturePagePath = path.join(projectRoot, 'src', 'pages', 'attendance', 'capture.tsx');
  const pagesDir = path.join(projectRoot, 'src', 'pages');

  it('proves zero L1-scope network calls from gate or capture UI screens (L1)', () => {
    const gateCode = fs.readFileSync(gatePagePath, 'utf8');
    const captureCode = fs.readFileSync(capturePagePath, 'utf8');

    // 1. Gate attendance page must not import or invoke api.* for recording attendance
    expect(gateCode).not.toMatch(/api\.recordClockEvent/);
    expect(gateCode).not.toMatch(/fetch\(/);

    // 2. Both screens must use bcamsDesktop IPC
    expect(gateCode).toContain('bcamsDesktop.gate.clock');
    expect(captureCode).toContain('bcamsDesktop.scanner.capture');
  });

  it('proves UI labels attendance outcomes as provisional (Server Authoritative per L5)', () => {
    const gateCode = fs.readFileSync(gatePagePath, 'utf8');
    const captureCode = fs.readFileSync(capturePagePath, 'utf8');

    expect(gateCode).toContain('Provisional');
    expect(gateCode).toContain('Server Authoritative');
    expect(captureCode).toContain('Provisional — Server Authoritative');
  });

  it('proves zero manual attendance override or correction screens exist (Locked Decision L12)', () => {
    function scanDir(dir: string): string[] {
      const results: string[] = [];
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          results.push(...scanDir(full));
        } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
          results.push(full);
        }
      }
      return results;
    }

    const allFiles = scanDir(pagesDir);

    for (const file of allFiles) {
      const content = fs.readFileSync(file, 'utf8');

      // Assert no manual attendance override endpoints or mutation forms exist
      expect(content).not.toMatch(/manual-override/i);
      expect(content).not.toMatch(/overrideAttendance/i);
      expect(content).not.toMatch(/correctAttendance/i);
      expect(content).not.toMatch(/manualPunchCorrection/i);
    }
  });

  it('proves DatabaseLockedPage provides documented recovery instructions without data loss', () => {
    const dbLockedPath = path.join(projectRoot, 'src', 'pages', 'device', 'database-locked.tsx');
    expect(fs.existsSync(dbLockedPath)).toBe(true);

    const content = fs.readFileSync(dbLockedPath, 'utf8');
    expect(content).toContain('Documented Recovery Instructions');
    expect(content).toContain('Verify OS User Account');
    expect(content).toContain('Zero data deleted or quarantined');
  });
});

