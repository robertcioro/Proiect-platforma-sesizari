import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from './client.ts';
import { categories, departments, institutions, responseTemplates, users } from './schema.ts';

// DATE FICTIVE. Nicio persoană sau instituție reală.
// ID-uri fixe, ca testele și dezvoltarea să le poată folosi direct.
export const DEMO = {
  north: {
    institutionId: '00000000-0000-4000-8000-00000000a001',
    slug: 'demo-nord',
    name: 'Primăria Demo Nord',
    // Centrul hărții (un oraș real, doar ca poziție de pornire a hărții).
    map: { lat: 45.7537, lng: 21.2257, zoom: 14 },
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
    map: { lat: 46.1866, lng: 21.3123, zoom: 14 },
    departmentId: '00000000-0000-4000-8000-00000000b101',
    categoryId: '00000000-0000-4000-8000-00000000b201',
    operatorId: '00000000-0000-4000-8000-00000000b301',
    fieldWorkerId: '00000000-0000-4000-8000-00000000b302',
    adminId: '00000000-0000-4000-8000-00000000b303',
  },
} as const;

/** Categoriile demo; prima („Drumuri”) are ID-ul DEMO.*.categoryId. */
export const DEMO_CATEGORIES = [
  { name: 'Drumuri', examples: 'Gropi, trotuare', slaHours: 240 },
  { name: 'Iluminat', examples: 'Becuri arse, stâlpi', slaHours: 120 },
  { name: 'Salubritate', examples: 'Gunoi, containere pline', slaHours: 72 },
  { name: 'Spații verzi', examples: 'Copaci, parcuri', slaHours: 240 },
  { name: 'Câini fără stăpân', examples: 'Câini agresivi, haite', slaHours: 48 },
  { name: 'Altele', examples: 'Orice altă problemă', slaHours: 720 },
] as const;

/** Răspunsuri-șablon demo (texte pentru cetățean). */
export const DEMO_TEMPLATES = [
  {
    title: 'Intervenție programată',
    body: 'Mulțumim pentru sesizare. Intervenția a fost programată și va fi efectuată în cel mai scurt timp.',
  },
  {
    title: 'Problemă rezolvată',
    body: 'Problema semnalată a fost rezolvată. Mulțumim că ne-ai ajutat să îmbunătățim orașul!',
  },
  {
    title: 'Informații insuficiente',
    body: 'Nu am putut identifica problema pe baza informațiilor primite. Te rugăm să trimiți o nouă sesizare, cu o poză și locul exact.',
  },
  {
    title: 'Competența altei instituții',
    body: 'Problema semnalată nu este în competența primăriei. Am transmis-o instituției responsabile, care o va prelua.',
  },
] as const;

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
      await tx
        .update(institutions)
        .set({
          settings: sql`jsonb_set(${institutions.settings}, '{map}', ${JSON.stringify(d.map)}::jsonb)`,
        })
        .where(
          and(eq(institutions.id, d.institutionId), sql`NOT (${institutions.settings} ? 'map')`),
        );
      const added = await tx
        .insert(institutions)
        .values({ id: d.institutionId, slug: d.slug, name: d.name, settings: { map: d.map } })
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
      // Categoriile din design (docs/BRIEF.md, secțiunea 11). ID-uri fixe: ...x201 – ...x206.
      const idPrefix = d.categoryId.slice(0, -1);
      await tx
        .insert(categories)
        .values(
          DEMO_CATEGORIES.map((c, i) => ({
            id: `${idPrefix}${i + 1}`,
            institutionId: d.institutionId,
            name: c.name,
            examples: c.examples,
            defaultDepartmentId: i === 0 ? d.departmentId : null,
            slaHours: c.slaHours,
            position: i + 1,
          })),
        )
        .onConflictDoNothing();

      // Răspunsuri-șablon. ID-uri fixe: ...x401 – ...x404.
      const tplPrefix = d.categoryId.slice(0, -3);
      await tx
        .insert(responseTemplates)
        .values(
          DEMO_TEMPLATES.map((tpl, i) => ({
            id: `${tplPrefix}40${i + 1}`,
            institutionId: d.institutionId,
            title: tpl.title,
            body: tpl.body,
            position: i + 1,
          })),
        )
        .onConflictDoNothing();

      const demoUsers = [
        { id: d.operatorId, role: 'operator', name: `Operator ${d.name}`, who: 'operator' },
        {
          id: d.fieldWorkerId,
          role: 'field_worker',
          name: `Executant ${d.name}`,
          who: 'teren',
          departmentId: d.departmentId,
        },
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
            departmentId: 'departmentId' in u ? u.departmentId : null,
            passwordHash,
          })
          .onConflictDoNothing()
          .returning({ id: users.id });
        if (addedUser.length > 0) inserted = true;
        if ('departmentId' in u) {
          await tx
            .update(users)
            .set({ departmentId: u.departmentId })
            .where(and(eq(users.id, u.id), isNull(users.departmentId)));
        }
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
