import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

describe('Environment Boundary Static Verification (Requirement & Acceptance)', () => {
  const srcDir = path.resolve(__dirname, '../src');

  function getAllTsFiles(dir: string): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    let files: string[] = [];

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files = files.concat(getAllTsFiles(fullPath));
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        files.push(fullPath);
      }
    }

    return files;
  }

  const sourceFiles = getAllTsFiles(srcDir);

  it('scans all core source files and verifies they exist', () => {
    expect(sourceFiles.length).toBeGreaterThan(10);
  });

  it('proves zero Electron, Node built-in, or DOM imports exist in @bcams/core src', () => {
    const forbiddenImports = [
      'electron',
      'fs',
      'path',
      'crypto',
      'net',
      'http',
      'https',
      'child_process',
      'os',
      'stream',
      'buffer',
      'util',
    ];

    const forbiddenGlobals = [
      'window.',
      'document.',
      'localStorage',
      'sessionStorage',
      'indexedDB',
    ];

    const violations: { file: string; rule: string; line: string }[] = [];

    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, 'utf-8');
      const lines = content.split('\n');

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        // Skip comments
        if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) {
          continue;
        }

        // Check import statements
        for (const forbidden of forbiddenImports) {
          const importPattern = new RegExp(`from\\s+['"](node:)?${forbidden}['"]`);
          const requirePattern = new RegExp(`require\\(['"](node:)?${forbidden}['"]\\)`);

          if (importPattern.test(line) || requirePattern.test(line)) {
            violations.push({
              file: path.relative(srcDir, filePath),
              rule: `Forbidden import: ${forbidden}`,
              line: line,
            });
          }
        }

        // Check DOM globals
        for (const globalName of forbiddenGlobals) {
          if (line.includes(globalName)) {
            violations.push({
              file: path.relative(srcDir, filePath),
              rule: `Forbidden DOM global: ${globalName}`,
              line: line,
            });
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

