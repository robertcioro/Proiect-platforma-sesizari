import { describe, expect, it } from 'vitest';
import { INSTITUTION_ROLES, STAFF_ROLES, isInstitutionRole } from '../src/index.ts';

describe('roluri', () => {
  it('super_admin nu este rol de instituție', () => {
    expect(isInstitutionRole('super_admin')).toBe(false);
  });

  it('toate celelalte roluri de personal țin de o instituție', () => {
    const others = STAFF_ROLES.filter((r) => r !== 'super_admin');
    expect([...INSTITUTION_ROLES].sort()).toEqual([...others].sort());
    for (const role of others) expect(isInstitutionRole(role)).toBe(true);
  });
});
