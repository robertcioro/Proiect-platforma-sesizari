import { describe, expect, it } from 'vitest';
import { isPmtiles } from '../src/map/tiles';

describe('fundalul hărții', () => {
  it('un fișier .pmtiles (pe serverul nostru sau alt domeniu) față de un server de imagini', () => {
    expect(isPmtiles('/date-harta/romania.pmtiles')).toBe(true);
    expect(isPmtiles('https://cdn.exemplu.ro/romania.pmtiles?v=2')).toBe(true);
    expect(isPmtiles('https://tile.openstreetmap.org/{z}/{x}/{y}.png')).toBe(false);
    expect(isPmtiles('/date-harta/romania.pmtiles.vechi')).toBe(false);
    expect(isPmtiles(undefined)).toBe(false);
  });
});
