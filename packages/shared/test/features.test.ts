import { describe, expect, it } from 'vitest';
import { FEATURES, resolveFeatures } from '../src/features.ts';

describe('funcțiile instituției', () => {
  it('implicit toate pornite; doar „false” explicit oprește', () => {
    const all = resolveFeatures({});
    expect(FEATURES.every((k) => all[k])).toBe(true);
    expect(resolveFeatures(null).fieldTeam).toBe(true);
    const some = resolveFeatures({ fieldTeam: false, publicMap: 'nu', necunoscut: false });
    expect(some.fieldTeam).toBe(false);
    expect(some.publicMap).toBe(true);
    expect(Object.keys(some)).toEqual([...FEATURES]);
  });
});
