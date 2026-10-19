import { createHash, randomBytes } from 'node:crypto';
import { schema, type Tx } from '@sesizo/db';
import type { StaffRole } from '@sesizo/shared';
import { and, eq, isNull } from 'drizzle-orm';

const { users, userInvitations } = schema;

export const INVITATION_DAYS = 7;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/**
 * O invitație nouă pentru un cont (valabilă 7 zile). Cele vechi, nefolosite, se anulează.
 * Întoarce token-ul în clar (pentru link); în bază rămâne doar hash-ul lui.
 */
export async function newInvitation(
  tx: Tx,
  p: { institutionId: string; userId: string; createdBy: string | null },
): Promise<string> {
  await tx
    .update(userInvitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(userInvitations.userId, p.userId),
        isNull(userInvitations.usedAt),
        isNull(userInvitations.revokedAt),
      ),
    );
  const token = randomBytes(32).toString('base64url');
  await tx.insert(userInvitations).values({
    institutionId: p.institutionId,
    userId: p.userId,
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + INVITATION_DAYS * 86_400_000),
    createdBy: p.createdBy,
  });
  return token;
}

/** Cont nou, fără parolă: persoana și-o alege din linkul de invitație. */
export async function createInvitedUser(
  tx: Tx,
  p: {
    institutionId: string;
    role: StaffRole;
    name: string;
    email: string;
    departmentId?: string | null;
    createdBy: string | null;
  },
): Promise<{ userId: string; token: string }> {
  const [u] = await tx
    .insert(users)
    .values({
      institutionId: p.institutionId,
      role: p.role,
      name: p.name,
      email: p.email.trim().toLowerCase(),
      departmentId: p.departmentId ?? null,
    })
    .returning({ id: users.id });
  const token = await newInvitation(tx, {
    institutionId: p.institutionId,
    userId: u!.id,
    createdBy: p.createdBy,
  });
  return { userId: u!.id, token };
}

/** Eroare de unicitate în PostgreSQL (ex. email deja folosit). */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
}
