import { describe, expect, it } from 'vitest';
import { FEATURES, OFF_BY_DEFAULT, resolveFeatures } from '../src/features.ts';

describe('funcțiile instituției', () => {
  it('implicit pornite (în afară de cele noi); doar „false” explicit oprește', () => {
    const all = resolveFeatures({});
    expect(FEATURES.filter((k) => !OFF_BY_DEFAULT.has(k)).every((k) => all[k])).toBe(true);
    expect(resolveFeatures(null).fieldTeam).toBe(true);
    const some = resolveFeatures({ fieldTeam: false, publicMap: 'nu', necunoscut: false });
    expect(some.fieldTeam).toBe(false);
    expect(some.publicMap).toBe(true);
    expect(Object.keys(some)).toEqual([...FEATURES]);
  });

  it('programările sunt oprite până le pornește proprietarul (doar „true” le pornește)', () => {
    expect(resolveFeatures({}).appointments).toBe(false);
    expect(resolveFeatures({ appointments: 'da' }).appointments).toBe(false);
    expect(resolveFeatures({ appointments: true }).appointments).toBe(true);
  });
});
