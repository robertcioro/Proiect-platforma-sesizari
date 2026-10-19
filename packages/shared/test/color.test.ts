import { describe, expect, it } from 'vitest';
import { checkBrandColor, contrastRatio, darken, relativeLuminance } from '../src/color.ts';

describe('contrastul culorilor (WCAG)', () => {
  it('valori de referință: alb/negru 21:1, aceeași culoare 1:1', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrastRatio('#1f4fd8', '#1f4fd8')).toBe(1);
    expect(relativeLuminance('#ffffff')).toBe(1);
    // Exemplu cunoscut: #767676 pe alb ≈ 4,54:1 (limita AA).
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('culoarea implicită trece; culorile deschise sunt refuzate', () => {
    expect(checkBrandColor('#1f4fd8')).toMatchObject({ ok: true });
    expect(checkBrandColor('#0b6b5d').ok).toBe(true);
    expect(checkBrandColor('#ffd400')).toMatchObject({ ok: false }); // galben
    expect(checkBrandColor('#4da3ff').ok).toBe(false); // albastru deschis
    // La limită: trece pe alb, dar nu și pe fundalul gri al paginii.
    expect(checkBrandColor('#767676').ok).toBe(false);
  });

  it('valori invalide sunt refuzate', () => {
    for (const bad of ['red', '#fff', '1f4fd8', '#1f4fd8;x', '']) {
      expect(checkBrandColor(bad)).toEqual({ ok: false, contrast: 0 });
    }
  });

  it('nuanța mai închisă păstrează formatul și chiar e mai închisă', () => {
    const d = darken('#1f4fd8');
    expect(d).toMatch(/^#[0-9a-f]{6}$/);
    expect(relativeLuminance(d)).toBeLessThan(relativeLuminance('#1f4fd8'));
    expect(darken('#000000')).toBe('#000000');
  });
});
