import { eq } from 'drizzle-orm';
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
 * Inserează datele demo dacă nu există. Se rulează cu conexiunea proprietarului.
 * `passwordHash` (opțional) se pune la toți utilizatorii demo, ca să se poată face login local.
 */
export async function seedDemo(
  db: Db,
  options: { passwordHash?: string } = {},
): Promise<{ inserted: boolean }> {
  const existing = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.id, DEMO.north.institutionId));
  if (existing.length > 0) return { inserted: false };

  const passwordHash = options.passwordHash ?? null;

  await db.transaction(async (tx) => {
    for (const d of [DEMO.north, DEMO.south]) {
      await tx.insert(institutions).values({ id: d.institutionId, slug: d.slug, name: d.name });
      await tx.insert(departments).values({
        id: d.departmentId,
        institutionId: d.institutionId,
        name: 'Drumuri și trotuare',
        email: `drumuri@${d.slug}.example.test`,
      });
      await tx.insert(categories).values({
        id: d.categoryId,
        institutionId: d.institutionId,
        name: 'Drumuri',
        examples: 'Gropi, trotuare',
        defaultDepartmentId: d.departmentId,
        slaHours: 240,
      });
      await tx.insert(users).values([
        {
          id: d.operatorId,
          institutionId: d.institutionId,
          role: 'operator',
          name: `Operator ${d.name}`,
          email: demoEmail(d, 'operator'),
          passwordHash,
        },
        {
          id: d.fieldWorkerId,
          institutionId: d.institutionId,
          role: 'field_worker',
          name: `Executant ${d.name}`,
          email: demoEmail(d, 'teren'),
          passwordHash,
        },
        {
          id: d.adminId,
          institutionId: d.institutionId,
          role: 'admin',
          name: `Admin ${d.name}`,
          email: demoEmail(d, 'admin'),
          passwordHash,
        },
      ]);
    }
  });
  return { inserted: true };
}
