import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from './client.ts';
import { categories, departments, institutions, users } from './schema.ts';

// DATE FICTIVE. Nicio persoană sau instituție reală.
// ID-uri fixe, ca testele și dezvoltarea să le poată folosi direct.
export const DEMO = {
  north: {
    institutionId: '00000000-0000-4000-8000-00000000a001',
    slug: 'demo-nord',
    name: 'Primăria Demo Nord',
    departmentId: '00000000-0000-4000-8000-00000000a101',
    categoryId: '00000000-0000-4000-8000-00000000a201',
    operatorId: '00000000-0000-4000-8000-00000000a301',
    fieldWorkerId: '00000000-0000-4000-8000-00000000a302',
    adminId: '00000000-0000-4000-8000-00000000a303',
  },
  south: {
    institutionId: '00000000-0000-4000-8000-00000000b001',
    slug: 'demo-sud',
    name: 'Primăria Demo Sud',
    departmentId: '00000000-0000-4000-8000-00000000b101',
    categoryId: '00000000-0000-4000-8000-00000000b201',
    operatorId: '00000000-0000-4000-8000-00000000b301',
    fieldWorkerId: '00000000-0000-4000-8000-00000000b302',
    adminId: '00000000-0000-4000-8000-00000000b303',
  },
} as const;

export type DemoInstitution = (typeof DEMO)[keyof typeof DEMO];

export function demoEmail(d: DemoInstitution, who: 'operator' | 'teren' | 'admin'): string {
  return `${who}@${d.slug}.example.test`;
}

/**
 * Adaugă datele demo care lipsesc (se poate rula de oricâte ori, nu șterge nimic).
 * Se rulează cu conexiunea proprietarului.
 * `passwordHash` (opțional) se pune la utilizatorii demo care nu au încă parolă.
 */
export async function seedDemo(
  db: Db,
  options: { passwordHash?: string } = {},
): Promise<{ inserted: boolean }> {
  const passwordHash = options.passwordHash ?? null;
  let inserted = false;

  await db.transaction(async (tx) => {
    for (const d of [DEMO.north, DEMO.south]) {
      const added = await tx
        .insert(institutions)
        .values({ id: d.institutionId, slug: d.slug, name: d.name })
        .onConflictDoNothing()
        .returning({ id: institutions.id });
      if (added.length > 0) inserted = true;

      await tx
        .insert(departments)
        .values({
          id: d.departmentId,
          institutionId: d.institutionId,
          name: 'Drumuri și trotuare',
          email: `drumuri@${d.slug}.example.test`,
        })
        .onConflictDoNothing();
      await tx
        .insert(categories)
        .values({
          id: d.categoryId,
          institutionId: d.institutionId,
          name: 'Drumuri',
          examples: 'Gropi, trotuare',
          defaultDepartmentId: d.departmentId,
          slaHours: 240,
        })
        .onConflictDoNothing();

      const demoUsers = [
        { id: d.operatorId, role: 'operator', name: `Operator ${d.name}`, who: 'operator' },
        { id: d.fieldWorkerId, role: 'field_worker', name: `Executant ${d.name}`, who: 'teren' },
        { id: d.adminId, role: 'admin', name: `Admin ${d.name}`, who: 'admin' },
      ] as const;
      for (const u of demoUsers) {
        const addedUser = await tx
          .insert(users)
          .values({
            id: u.id,
            institutionId: d.institutionId,
            role: u.role,
            name: u.name,
            email: demoEmail(d, u.who),
            passwordHash,
          })
          .onConflictDoNothing()
          .returning({ id: users.id });
        if (addedUser.length > 0) inserted = true;
        if (passwordHash) {
          await tx
            .update(users)
            .set({ passwordHash })
            .where(and(eq(users.id, u.id), isNull(users.passwordHash)));
        }
      }
    }
  });
  return { inserted };
}
