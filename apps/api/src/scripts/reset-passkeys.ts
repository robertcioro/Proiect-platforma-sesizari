// Recuperare: proprietarul platformei și-a pierdut cheia de securitate (telefon pierdut, cheie
// fizică stricată). Șterge cheile contului și închide sesiunile lui; la următoarea intrare
// folosește codul de 6 cifre și își adaugă o cheie nouă. Se rulează doar din terminal, de cine
// are acces la server (nu există o pagină pentru asta, ca să nu poată fi folosită de la distanță).
//   pnpm platform:reset-passkeys -- --email ana@exemplu.ro
import { parseArgs } from 'node:util';
import { createDb, schema, withTenant } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { and, eq } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import { loadConfig } from '../config.js';

const { values } = parseArgs({
  // pnpm poate trimite mai departe și separatorul „--”: îl ignorăm.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { email: { type: 'string' } },
});
const email = values.email?.trim().toLowerCase();
if (!email) {
  console.error('Folosire: pnpm platform:reset-passkeys -- --email adresa@exemplu.ro');
  process.exit(1);
}

const config = loadConfig(process.env);
const { db, close } = createDb(config.databaseUrl, { max: 1 });
try {
  const removed = await withTenant(db, PLATFORM_INSTITUTION_ID, async (tx) => {
    const [user] = await tx
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        and(
          eq(schema.users.institutionId, PLATFORM_INSTITUTION_ID),
          eq(schema.users.email, email),
          eq(schema.users.role, 'super_admin'),
        ),
      );
    if (!user) return null;
    const keys = await tx
      .delete(schema.userPasskeys)
      .where(
        and(
          eq(schema.userPasskeys.institutionId, PLATFORM_INSTITUTION_ID),
          eq(schema.userPasskeys.userId, user.id),
        ),
      )
      .returning({ id: schema.userPasskeys.id });
    await tx
      .delete(schema.sessions)
      .where(
        and(
          eq(schema.sessions.institutionId, PLATFORM_INSTITUTION_ID),
          eq(schema.sessions.userId, user.id),
        ),
      );
    await writeAudit(tx, {
      institutionId: PLATFORM_INSTITUTION_ID,
      action: 'auth.passkeys_reset',
      entityType: 'user',
      entityId: user.id,
      metadata: { removed: keys.length, via: 'terminal' },
    });
    return keys.length;
  });
  if (removed === null) {
    console.error('Nu există un cont de super-admin cu acest email.');
    process.exitCode = 1;
  } else {
    console.log(`\nAm șters ${removed} chei de securitate și am închis sesiunile contului.`);
    console.log('La următoarea intrare: parola + codul de 6 cifre, apoi adaugă o cheie nouă.\n');
  }
} finally {
  await close();
}
