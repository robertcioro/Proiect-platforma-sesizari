/**
 * Rolurile personalului. Cetățenii nu sunt utilizatori de personal:
 * la MVP se verifică per sesizare, iar conturile de cetățean (ulterior)
 * vor sta într-o tabelă separată.
 */
export const STAFF_ROLES = ['operator', 'field_worker', 'admin', 'super_admin'] as const;

export type StaffRole = (typeof STAFF_ROLES)[number];

/** Rolurile legate de o instituție. Doar super_admin este la nivel de platformă. */
export const INSTITUTION_ROLES = [
  'operator',
  'field_worker',
  'admin',
] as const satisfies readonly StaffRole[];

export function isInstitutionRole(role: StaffRole): boolean {
  return (INSTITUTION_ROLES as readonly StaffRole[]).includes(role);
}
