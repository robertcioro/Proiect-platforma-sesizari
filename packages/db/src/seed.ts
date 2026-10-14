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
  },
  south: {
    institutionId: '00000000-0000-4000-8000-00000000b001',
    slug: 'demo-sud',
    name: 'Primăria Demo Sud',
    departmentId: '00000000-0000-4000-8000-00000000b101',
    categoryId: '00000000-0000-4000-8000-00000000b201',
    operatorId: '00000000-0000-4000-8000-00000000b301',
  },
} as const;

/** Inserează datele demo dacă nu există. Se rulează cu conexiunea proprietarului. */
export async function seedDemo(db: Db): Promise<{ inserted: boolean }> {
  const existing = await db
    .select({ id: institutions.id })
    .from(institutions)
    .where(eq(institutions.id, DEMO.north.institutionId));
  if (existing.length > 0) return { inserted: false };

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
      await tx.insert(users).values({
        id: d.operatorId,
        institutionId: d.institutionId,
        role: 'operator',
        name: `Operator ${d.name}`,
        email: `operator@${d.slug}.example.test`,
      });
    }
  });
  return { inserted: true };
}
