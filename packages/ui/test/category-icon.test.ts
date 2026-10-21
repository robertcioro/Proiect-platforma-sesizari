import { describe, expect, it } from 'vitest';
import { categoryKind } from '../src/CategoryIcon';

describe('iconița categoriei, după nume', () => {
  it('recunoaște categoriile uzuale (cu sau fără diacritice)', () => {
    expect(categoryKind('Drumuri')).toBe('road');
    expect(categoryKind('Gropi și trotuare')).toBe('road');
    expect(categoryKind('Iluminat public')).toBe('light');
    expect(categoryKind('Salubritate')).toBe('trash');
    expect(categoryKind('Spații verzi')).toBe('green');
    expect(categoryKind('Câini fără stăpân')).toBe('animal');
    expect(categoryKind('Semafoare')).toBe('traffic');
    expect(categoryKind('Apă și canalizare')).toBe('water');
  });
  it('altceva → iconița generală', () => {
    expect(categoryKind('Altele')).toBe('other');
    expect(categoryKind('Zgomot')).toBe('other');
  });
});
