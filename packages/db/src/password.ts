import { hash, verify } from '@node-rs/argon2';

// Argon2id cu parametrii recomandați de OWASP (19 MiB memorie, 2 iterații, 1 fir).
// Parametrii sunt salvați în hash, deci pot fi crescuți ulterior fără a strica parolele vechi.
const OPTIONS = {
  algorithm: 2, // Algorithm.Argon2id (enum-ul bibliotecii nu poate fi importat direct)
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Folosit când contul nu există, ca durata răspunsului să fie aceeași
// (altfel s-ar putea afla, după timp, ce emailuri au cont).
let dummyHash: Promise<string> | undefined;
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hashPassword('parola-inexistenta-pentru-timp-constant');
  await verifyPassword(await dummyHash, password);
  return false;
}
