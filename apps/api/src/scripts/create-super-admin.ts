// Creează un cont de super-admin (proprietarul platformei) și afișează linkul de invitație.
// Se rulează doar din terminal, de cine are acces la server: nu există o pagină pentru asta.
//   pnpm platform:super-admin -- --email ana@exemplu.ro --name "Ana Pop"
import { parseArgs } from 'node:util';
import { createDb, withTenant } from '@sesizo/db';
import { PLATFORM_INSTITUTION_ID } from '@sesizo/shared';
import { writeAudit } from '../audit.js';
import { createInvitedUser, INVITATION_DAYS, isUniqueViolation } from '../admin/invitations.js';
import { loadConfig } from '../config.js';

const { values } = parseArgs({
  // pnpm poate trimite mai departe și separatorul „--”: îl ignorăm.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { email: { type: 'string' }, name: { type: 'string' } },
});
const email = values.email?.trim().toLowerCase();
const name = values.name?.trim();
if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length < 2) {
  console.error(
    'Folosire: pnpm platform:super-admin -- --email adresa@exemplu.ro --name "Nume Prenume"',
  );
  process.exit(1);
}

const config = loadConfig(process.env);
const { db, close } = createDb(config.databaseUrl, { max: 1 });
try {
  const token = await withTenant(db, PLATFORM_INSTITUTION_ID, async (tx) => {
    const { userId, token } = await createInvitedUser(tx, {
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name,
      email,
      createdBy: null,
    });
    await writeAudit(tx, {
      institutionId: PLATFORM_INSTITUTION_ID,
      action: 'user.created',
      entityType: 'user',
      entityId: userId,
      metadata: { role: 'super_admin', via: 'terminal' },
    });
    return token;
  });
  console.log(`\nCont de super-admin creat pentru ${name} <${email}>.`);
  console.log(
    `Deschide linkul de mai jos (valabil ${INVITATION_DAYS} zile), alege parola, apoi activează 2FA:\n`,
  );
  console.log(`  ${config.staffBaseUrl}/invitatie/${token}\n`);
} catch (e) {
  if (isUniqueViolation(e)) {
    console.error('Există deja un cont cu acest email.');
    process.exitCode = 1;
  } else {
    throw e;
  }
} finally {
  await close();
}
