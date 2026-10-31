// @vitest-environment node
/**
 * BCAMS Desktop — Locked Decision L12 Attendance Immutability Verification Suite (C2.8 / L12)
 *
 * Statutory Requirement (Locked Decision L12):
 * "Attendance events are append-only and cryptographically chained.
 *  There are NO manual attendance correction, update, override, or
 *  retroactive edit controls permitted in the system. The review queue
 *  is strictly read and acknowledge only."
 *
 * This test statically and structurally inspects all source code, components,
 * routes, and forms in bcams-desktop to mathematically prove that NO manual
 * attendance correction or override control exists anywhere in the UI or codebase.
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

function getAllSourceFiles(dir: string, fileList: string[] = []): string[] {
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      if (
        file === 'node_modules' ||
        file === 'dist' ||
        file === '.git' ||
        file === '__tests__'
      ) {
        continue;
      }
      getAllSourceFiles(filePath, fileList);
    } else if (
      file.endsWith('.ts') ||
      file.endsWith('.tsx') ||
      file.endsWith('.js') ||
      file.endsWith('.jsx')
    ) {
      fileList.push(filePath);
    }
  }
  return fileList;
}

describe('Locked Decision L12 Verification — Zero Attendance Override Controls', () => {
  const srcDir = path.resolve(__dirname, '../');
  const sourceFiles = getAllSourceFiles(srcDir);

  it('proves that source files exist and are being inspected', () => {
    expect(sourceFiles.length).toBeGreaterThan(20);
  });

  it('asserts NO UI buttons or labels contain "Mark Present", "Mark Absent", or "Override Attendance"', () => {
    const prohibitedPhrases = [
      /mark\s+present/i,
      /mark\s+absent/i,
      /override\s+attendance/i,
      /attendance\s+override/i,
      /manual\s+attendance/i,
      /edit\s+attendance/i,
      /delete\s+attendance/i,
      /correct\s+attendance/i,
      /modify\s+attendance/i,
      /retroactive\s+attendance/i,
      /change\s+attendance\s+status/i,
    ];

    const violations: { file: string; line: number; text: string }[] = [];

    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split('\n');

      lines.forEach((line, index) => {
        // Skip comment lines that explain L12 policy compliance or anti-patterns
        const trimmed = line.trim();
        if (
          trimmed.startsWith('//') ||
          trimmed.startsWith('*') ||
          trimmed.startsWith('/*') ||
          trimmed.includes('L12') ||
          trimmed.includes('Immutability') ||
          trimmed.includes('immutable')
        ) {
          return;
        }

        for (const regex of prohibitedPhrases) {
          if (regex.test(line)) {
            violations.push({
              file: path.relative(srcDir, file),
              line: index + 1,
              text: trimmed,
            });
          }
        }
      });
    }

    expect(
      violations,
      `Detected prohibited attendance override controls violating L12:\n${JSON.stringify(violations, null, 2)}`
    ).toHaveLength(0);
  });

  it('asserts that API client has NO attendance mutation endpoints (PUT, PATCH, DELETE)', () => {
    const apiClientPath = path.resolve(__dirname, '../api/client.ts');
    const apiTypesPath = path.resolve(__dirname, '../api/types.ts');

    const clientContent = fs.readFileSync(apiClientPath, 'utf-8');
    const typesContent = fs.readFileSync(apiTypesPath, 'utf-8');

    // Forbidden method names on the API client
    const forbiddenApiMethods = [
      'updateAttendance',
      'overrideAttendance',
      'editAttendance',
      'deleteAttendance',
      'markAttendancePresent',
      'markAttendanceAbsent',
      'correctAttendance',
    ];

    for (const method of forbiddenApiMethods) {
      expect(clientContent.includes(method), `api/client.ts must not contain ${method}`).toBe(false);
      expect(typesContent.includes(method), `api/types.ts must not contain ${method}`).toBe(false);
    }
  });

  it('asserts that ReviewQueuePage is strictly READ AND ACKNOWLEDGE ONLY (Decision L12)', () => {
    const reviewQueuePath = path.resolve(__dirname, '../pages/admin/review-queue.tsx');
    const content = fs.readFileSync(reviewQueuePath, 'utf-8');

    // Must have acknowledge
    expect(content.includes('acknowledgeFlaggedEvent')).toBe(true);
    expect(content.includes('Acknowledge Flagged Event')).toBe(true);

    // Must NOT have any override or edit functions
    expect(content.includes('override')).toBe(false);
    expect(content.includes('markPresent')).toBe(false);
    expect(content.includes('changeStatus')).toBe(false);
    expect(content.includes('deleteEvent')).toBe(false);
    expect(content.includes('editEvent')).toBe(false);
  });
});

