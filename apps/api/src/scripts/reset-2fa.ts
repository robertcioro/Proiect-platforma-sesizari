// Recuperare: un cont de personal și-a pierdut aplicația de coduri (telefon pierdut sau schimbat).
// Șterge 2FA și închide sesiunile contului; la următoarea intrare: parola, apoi un cod QR nou.
// Pentru proprietarul platformei e singura cale (deasupra lui nu e niciun admin); pentru
// angajații primăriilor, adminul lor o poate face din Setări → Utilizatori.
// Se rulează doar din terminal, de cine are acces la server (nu există o pagină pentru asta).
//   pnpm user:reset-2fa -- --email ana@exemplu.ro
//   pnpm user:reset-2fa -- --email ana@exemplu.ro --passkeys   (șterge și cheile de securitate)
import { parseArgs } from 'node:util';
import { createDb } from '@sesizo/db';
import { resetTwoFactor } from '../auth/reset-2fa.js';
import { loadConfig } from '../config.js';

const { values } = parseArgs({
  // pnpm poate trimite mai departe și separatorul „--”: îl ignorăm.
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { email: { type: 'string' }, passkeys: { type: 'boolean', default: false } },
});
if (!values.email) {
  console.error('Folosire: pnpm user:reset-2fa -- --email adresa@exemplu.ro [--passkeys]');
  process.exit(1);
}

const config = loadConfig(process.env);
const { db, close } = createDb(config.databaseUrl, { max: 1 });
try {
  const result = await resetTwoFactor(db, values.email, { passkeys: values.passkeys });
  if (!result) {
    console.error('Nu există un cont de personal cu acest email.');
    process.exitCode = 1;
  } else {
    console.log(`\nAm resetat autentificarea în doi pași pentru ${result.email} (${result.role}).`);
    if (values.passkeys) console.log(`Chei de securitate șterse: ${result.passkeys}.`);
    console.log('Sesiunile contului au fost închise.');
    console.log(
      'La următoarea intrare: parola, apoi scanează codul QR nou cu aplicația de coduri.\n',
    );
  }
} finally {
  await close();
}
