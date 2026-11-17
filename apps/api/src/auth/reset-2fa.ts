import { schema, withTenant, type Db } from '@sesizo/db';
import { and, eq, sql } from 'drizzle-orm';
import { writeAudit } from '../audit.js';
import { deleteRecoveryCodes } from './recovery-codes.js';

export interface TwoFactorReset {
  email: string;
  role: string;
  institutionId: string;
  passkeys: number;
}

/**
 * Recuperare din terminal: contul și-a pierdut aplicația de coduri (și, opțional, cheile de
 * securitate). Șterge 2FA și închide sesiunile; la următoarea intrare, parola + un cod QR nou.
 * Pentru oricine din personal, inclusiv proprietarul platformei (deasupra lui nu e niciun admin).
 * null = niciun cont de personal cu acest email.
 */
export async function resetTwoFactor(
  db: Db,
  email: string,
  opts: { passkeys?: boolean } = {},
): Promise<TwoFactorReset | null> {
  const wanted = email.trim().toLowerCase();
  // Contul poate fi în orice instituție (și în cea a platformei); fiecare se citește cu propriul
  // context de izolare (RLS), ca în lucrările automate.
  const ids = await db.execute<{ institution_id: string }>(
    sql`select institution_id from system_institution_ids()`,
  );
  for (const { institution_id: institutionId } of ids) {
    const done = await withTenant(db, institutionId, async (tx) => {
      const [user] = await tx
        .select({ id: schema.users.id, role: schema.users.role })
        .from(schema.users)
        .where(
          and(
            eq(schema.users.institutionId, institutionId),
            sql`lower(${schema.users.email}) = ${wanted}`,
          ),
        );
      if (!user) return null;
      await tx
        .update(schema.users)
        .set({
          totpSecretEnc: null,
          totpPendingSecretEnc: null,
          totpEnabledAt: null,
          totpLastUsedStep: null,
          updatedAt: new Date(),
        })
        .where(and(eq(schema.users.institutionId, institutionId), eq(schema.users.id, user.id)));
      await deleteRecoveryCodes(tx, institutionId, user.id);
      const keys = opts.passkeys
        ? await tx
            .delete(schema.userPasskeys)
            .where(
              and(
                eq(schema.userPasskeys.institutionId, institutionId),
                eq(schema.userPasskeys.userId, user.id),
              ),
            )
            .returning({ id: schema.userPasskeys.id })
        : [];
      await tx
        .delete(schema.sessions)
        .where(
          and(
            eq(schema.sessions.institutionId, institutionId),
            eq(schema.sessions.userId, user.id),
          ),
        );
      await writeAudit(tx, {
        institutionId,
        action: 'user.2fa_reset',
        entityType: 'user',
        entityId: user.id,
        metadata: { via: 'terminal', passkeys: keys.length },
      });
      return { email: wanted, role: user.role, institutionId, passkeys: keys.length };
    });
    if (done) return done;
  }
  return null;
}
