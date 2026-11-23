import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

describe('Electron Branding & Institutional Assets', () => {
  const rootDir = path.resolve(__dirname, '../..');

  it('verifies platform icons exist in public/icons and public/icon.png', () => {
    const pngPath = path.join(rootDir, 'public/icons/icon.png');
    const icnsPath = path.join(rootDir, 'public/icons/icon.icns');
    const icoPath = path.join(rootDir, 'public/icons/icon.ico');
    const rootIconPath = path.join(rootDir, 'public/icon.png');
    expect(fs.existsSync(pngPath)).toBe(true);
    expect(fs.existsSync(icnsPath)).toBe(true);
    expect(fs.existsSync(icoPath)).toBe(true);
    expect(fs.existsSync(rootIconPath)).toBe(true);
    expect(fs.statSync(icnsPath).size).toBeGreaterThan(1000);
    expect(fs.statSync(icoPath).size).toBeGreaterThan(1000);
  });

  it('verifies package.json build configuration specifies platform-specific icons', () => {
    const pkgPath = path.join(rootDir, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    expect(pkg.build?.icon).toBe('public/icons/icon.png');
    expect(pkg.build?.mac?.icon).toBe('public/icons/icon.icns');
    expect(pkg.build?.win?.icon).toBe('public/icons/icon.ico');
    expect(pkg.build?.linux?.icon).toBe('public/icons/icon.png');
  });

  it('verifies index.html specifies the FAMSAS crest favicon', () => {
    const htmlPath = path.join(rootDir, 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html).toContain('<link rel="icon" type="image/png" href="/brand/famsas-logo-color.png" />');
  });

  it('verifies official FAMSAS institutional logo assets exist in public/brand', () => {
    const brandDir = path.join(rootDir, 'public/brand');
    expect(fs.existsSync(path.join(brandDir, 'famsas-logo-color.png'))).toBe(true);
    expect(fs.existsSync(path.join(brandDir, 'famsas-logo-white.png'))).toBe(true);
    expect(fs.existsSync(path.join(brandDir, 'famsas-logo-slate.png'))).toBe(true);
  });
});

