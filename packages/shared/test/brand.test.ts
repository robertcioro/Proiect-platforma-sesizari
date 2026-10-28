import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { brandId, readBrandFile } from '../src/brand.ts';

const dir = mkdtempSync(join(tmpdir(), 'brand-'));
mkdirSync(join(dir, 'proba'));
writeFileSync(join(dir, 'proba', 'logo.svg'), '<svg/>');
writeFileSync(join(dir, 'secret.txt'), 'nu');

describe('logo-ul produsului', () => {
  it('setarea: doar un nume simplu de folder', () => {
    expect(brandId('sesizo')).toBe('sesizo');
    expect(brandId(' sesizo ')).toBe('sesizo');
    expect(brandId(undefined)).toBeNull();
    expect(brandId('')).toBeNull();
    expect(brandId('../etc')).toBeNull();
    expect(brandId('Sesizo/x')).toBeNull();
  });

  it('se citesc doar fișierele de pe listă, din folderul ales', async () => {
    expect((await readBrandFile(dir, 'proba', 'logo.svg'))?.toString()).toBe('<svg/>');
    expect(await readBrandFile(dir, 'proba', 'icon.svg')).toBeNull(); // pe listă, dar lipsește
    expect(await readBrandFile(dir, null, 'logo.svg')).toBeNull();
    expect(await readBrandFile(dir, 'proba', '../secret.txt')).toBeNull();
    expect(await readBrandFile(dir, '..', 'secret.txt')).toBeNull();
    expect(await readBrandFile(dir, 'proba', 'logo.svg/../../secret.txt')).toBeNull();
  });
});
