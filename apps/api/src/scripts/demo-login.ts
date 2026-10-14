// Probă interactivă de login (doar pentru dezvoltare locală, cu conturile demo).
// Pornește API-ul pe un port liber și parcurge pașii exact ca un browser:
// parolă → (activare 2FA cu cod QR) → cod din telefon → profil și departamente.
import { createInterface } from 'node:readline/promises';
import qrcode from 'qrcode-terminal';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';

const config = loadConfig(process.env);
if (config.env === 'production') throw new Error('Scriptul de probă nu rulează în producție.');

const app = await createApp(config);
await app.listen(0, '127.0.0.1');
const address = app.getHttpServer().address() as { port: number };
const base = `http://127.0.0.1:${address.port}`;
const rl = createInterface({ input: process.stdin, output: process.stdout });

let cookie = '';
async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0]!;
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

try {
  console.log('\n=== Probă de login (date demo, doar local) ===\n');
  const email =
    (await rl.question('Email [admin@demo-nord.example.test]: ')).trim() ||
    'admin@demo-nord.example.test';
  const password = (await rl.question('Parola (vezi DEMO_USER_PASSWORD în .env): ')).trim();

  const login = await call('POST', '/auth/login', { email, password });
  if (login.status !== 200) {
    console.log(`\n✗ Login refuzat (${login.status}): ${login.data?.message ?? ''}`);
  } else {
    console.log('\n✓ Parola e corectă. Urmează autentificarea în doi pași.');

    let step = login.data.state as string;
    if (step === 'mfa_setup_required') {
      const setup = await call('POST', '/auth/2fa/setup');
      console.log('\nPrima autentificare: activează 2FA.');
      console.log('Deschide pe telefon Google Authenticator sau Microsoft Authenticator,');
      console.log('apasă „+” → „Scanează un cod QR” și scanează codul de mai jos:\n');
      qrcode.generate(setup.data.otpauthUri, { small: true });
      console.log(`Dacă nu poți scana, introdu manual cheia: ${setup.data.secret}\n`);
    }

    for (let attempt = 1; attempt <= 3 && step !== 'active'; attempt++) {
      const code = (await rl.question('Codul de 6 cifre din aplicație: ')).trim();
      const path = step === 'mfa_setup_required' ? '/auth/2fa/enable' : '/auth/2fa/verify';
      const r = await call('POST', path, { code });
      if (r.status === 200) step = r.data.state;
      else console.log(`✗ ${r.data?.message ?? 'Cod refuzat'} Mai încearcă.`);
    }

    if (step === 'active') {
      const me = await call('GET', '/auth/me');
      const deps = await call('GET', '/departments');
      console.log('\n✓ Autentificat complet.');
      console.log(`  Nume:       ${me.data.name}`);
      console.log(`  Rol:        ${me.data.role}`);
      console.log(`  Instituție: ${me.data.institution.name}`);
      console.log(`  Departamente vizibile (doar ale instituției tale):`);
      for (const d of deps.data) console.log(`   - ${d.name}`);
      await call('POST', '/auth/logout');
      console.log('\n✓ Delogat. Sesiunea a fost închisă.');
    }
  }
} finally {
  rl.close();
  await app.close();
}
