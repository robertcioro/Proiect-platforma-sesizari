import { schema, type Tx } from '@sesizo/db';
import { and, count, eq, isNull } from 'drizzle-orm';
import { createHmac, randomInt } from 'node:crypto';

const { userRecoveryCodes: codes } = schema;

/** Câte coduri primește o persoană și de la câte rămase o avertizăm. */
export const RECOVERY_CODE_COUNT = 10;
export const RECOVERY_CODES_LOW = 2;

// Fără caractere ușor de confundat (0/O, 1/I/L): 31 de simboluri, 8 pe cod (aproape 40 de biți).
const SYMBOLS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Un cod nou, de forma „7KQ4-M2XP”. */
export function newRecoveryCode(): string {
  let s = '';
  for (let i = 0; i < 8; i++) s += SYMBOLS[randomInt(SYMBOLS.length)];
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

/** Ce scrie persoana: fără spații și cratime, cu litere mari. */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '');
}

export function hashRecoveryCode(code: string, key: Buffer): string {
  return createHmac('sha256', key).update(normalizeRecoveryCode(code)).digest('hex');
}

const ofUser = (institutionId: string, userId: string) =>
  and(eq(codes.institutionId, institutionId), eq(codes.userId, userId));

/** Coduri noi (cele vechi nu mai merg). Întoarce codurile în clar: se arată o singură dată. */
export async function issueRecoveryCodes(
  tx: Tx,
  institutionId: string,
  userId: string,
  key: Buffer,
): Promise<string[]> {
  await tx.delete(codes).where(ofUser(institutionId, userId));
  const plain = new Set<string>();
  while (plain.size < RECOVERY_CODE_COUNT) plain.add(newRecoveryCode());
  await tx
    .insert(codes)
    .values([...plain].map((c) => ({ institutionId, userId, codeHash: hashRecoveryCode(c, key) })));
  return [...plain];
}

/** Folosește un cod (o singură dată). Întoarce câte au rămas, sau null dacă e greșit/folosit. */
export async function consumeRecoveryCode(
  tx: Tx,
  institutionId: string,
  userId: string,
  code: string,
  key: Buffer,
): Promise<number | null> {
  const used = await tx
    .update(codes)
    .set({ usedAt: new Date() })
    .where(
      and(
        ofUser(institutionId, userId),
        eq(codes.codeHash, hashRecoveryCode(code, key)),
        isNull(codes.usedAt),
      ),
    )
    .returning({ id: codes.id });
  if (!used.length) return null;
  return remainingRecoveryCodes(tx, institutionId, userId);
}

export async function remainingRecoveryCodes(
  tx: Tx,
  institutionId: string,
  userId: string,
): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(codes)
    .where(and(ofUser(institutionId, userId), isNull(codes.usedAt)));
  return row?.n ?? 0;
}

/** La resetarea 2FA (de admin sau din terminal), codurile vechi dispar. */
export async function deleteRecoveryCodes(tx: Tx, institutionId: string, userId: string) {
  await tx.delete(codes).where(ofUser(institutionId, userId));
}
