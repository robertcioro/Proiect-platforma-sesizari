/*
 * Testul de stres al platformei (doar local, pe baza de test sesizo_test, cu date fictive).
 *   pnpm --filter @sesizo/e2e stress
 *
 * 1. Recreează baza de test, compilează și pornește API-ul de două ori:
 *    - „capacitate” (port 4101): limitele de încercări ridicate, ca să măsurăm cât duce serverul;
 *    - „apărare” (port 4102): limitele reale, ca să vedem că roboții sunt opriți.
 * 2. Pregătește operatori cu sesiuni deschise și dovezi anti-spam rezolvate dinainte.
 * 3. Rulează scenariile k6 (stress/scenarios.js), pe rând.
 * 4. Verifică în bază că nu s-a pierdut și nu s-a dublat nimic (coduri, numere de înregistrare,
 *    lanțul jurnalului) și scrie raportul în stress/results/.
 *
 * Pe un laptop, cifrele arată unde sunt punctele slabe, nu capacitatea serverului real.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, hashPassword, schema } from '@sesizo/db';
import { DEMO, resetTestDatabase } from '@sesizo/db/testing';
import { solveChallenge } from 'altcha-lib';
import { deriveKey } from 'altcha-lib/algorithms/pbkdf2';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { Secret, TOTP } from 'otpauth';

try {
  process.loadEnvFile(new URL('../../.env', import.meta.url));
} catch {
  // ignorat
}

const HERE = new URL('./', import.meta.url);
const RESULTS = new URL('results/', HERE);
const API_DIR = new URL('../../apps/api/', HERE);
const K6 = process.env.K6_BIN ?? join(homedir(), '.local/bin/k6');
const PASSWORD = 'Parola-Stres-2026!';
const OPERATORS = Number(process.env.STRESS_OPERATORS ?? 20);
const ALTCHAS = Number(process.env.STRESS_ALTCHAS ?? 2500);

const appUrl = process.env.TEST_DATABASE_URL_APP;
const ownerUrl = process.env.TEST_DATABASE_URL_OWNER;
if (!appUrl?.includes('_test') || !ownerUrl?.includes('_test')) {
  throw new Error('Lipsesc TEST_DATABASE_URL_APP / TEST_DATABASE_URL_OWNER (bază *_test).');
}

function apiEnv(port: number, limits: 'high' | 'real'): NodeJS.ProcessEnv {
  const high = limits === 'high';
  return {
    ...process.env,
    NODE_ENV: 'development',
    API_PORT: String(port),
    DATABASE_URL_APP: appUrl,
    LOGIN_RATE_LIMIT_PER_MINUTE: high ? '100000' : '10',
    REPORT_RATE_LIMIT_PER_HOUR: high ? '1000000' : '10',
    VERIFY_RATE_LIMIT_PER_HOUR: high ? '1000000' : '20',
    REPORTS_PER_EMAIL_PER_DAY: '5',
    // Dificultate mică doar ca să putem rezolva dinainte mii de dovezi; verificarea e aceeași.
    ALTCHA_COST: '10',
    MAIL_MODE: 'smtp',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    JOBS_INTERVAL_SECONDS: '3600',
    STORAGE_DIR: join(tmpdir(), `sesizo-stress-${port}`),
    PUBLIC_BASE_URL: 'http://127.0.0.1:4100',
    STAFF_BASE_URL: 'http://127.0.0.1:4103',
  };
}

async function waitFor(url: string) {
  for (let i = 0; i < 120; i++) {
    if (
      await fetch(url).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Nu a pornit: ${url}`);
}

/** Un operator nou, intrat complet (parolă + activare 2FA): întoarce cookie-ul de sesiune. */
async function operatorSession(base: string, email: string): Promise<string> {
  const post = async (path: string, body: unknown, cookie?: string) => {
    const res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    const sid = res.headers.getSetCookie().find((c) => c.startsWith('sid='));
    return { json: (await res.json()) as Record<string, string>, cookie: sid?.split(';')[0] };
  };
  const login = await post('/auth/login', { email, password: PASSWORD });
  const setup = await post('/auth/2fa/setup', {}, login.cookie);
  const code = new TOTP({ secret: Secret.fromBase32(setup.json.secret!) }).generate();
  const active = await post('/auth/2fa/enable', { code }, login.cookie);
  return active.cookie!;
}

async function altchas(base: string, n: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const challenge = await (await fetch(`${base}/public/challenge`)).json();
    const solution = await solveChallenge({ challenge, deriveKey });
    out.push(Buffer.from(JSON.stringify({ challenge, solution })).toString('base64'));
  }
  return out;
}

async function integrity() {
  const { db, close } = createDb(ownerUrl!, { max: 1 });
  try {
    const one = async (q: ReturnType<typeof sql>) => (await db.execute<{ n: number }>(q))[0]!.n;
    const result = {
      reports: await one(sql`select count(*)::int n from reports`),
      duplicateCodes: await one(sql`
        select count(*)::int n from (select institution_id, code from reports
          group by 1, 2 having count(*) > 1) d`),
      duplicateRegistrations: await one(sql`
        select count(*)::int n from (select institution_id, registration_number,
          extract(year from registration_date) from reports where registration_number is not null
          group by 1, 2, 3 having count(*) > 1) d`),
      reportsWithoutHistory: await one(sql`
        select count(*)::int n from reports r where not exists
          (select 1 from report_status_history h where h.report_id = r.id)`),
      auditRowsOutsideChain: await one(sql`
        select count(*)::int n from audit_log where institution_id is not null and row_hash is null`),
      brokenChains: 0,
    };
    for (const inst of [DEMO.north, DEMO.south]) {
      const [r] = await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.institution_id', ${inst.institutionId}, true)`);
        return tx.execute<{ broken_id: string | null }>(
          sql`select broken_id from audit_verify_chain()`,
        );
      });
      if (r?.broken_id) result.brokenChains++;
    }
    return result;
  } finally {
    await close();
  }
}

const children: ChildProcess[] = [];
const stopAll = () => children.forEach((c) => c.kill('SIGTERM'));
process.on('SIGINT', () => {
  stopAll();
  process.exit(1);
});

try {
  mkdirSync(RESULTS, { recursive: true });
  console.log('1/5 Bază de test curată…');
  await resetTestDatabase({ passwordHash: await hashPassword(PASSWORD) });

  console.log('2/5 Compilare și pornire API (capacitate: 4101, apărare: 4102)…');
  const build = spawnSync('pnpm', ['build'], { cwd: API_DIR, stdio: 'inherit' });
  if (build.status !== 0) throw new Error('Compilarea API-ului a eșuat.');
  for (const [port, limits] of [
    [4101, 'high'],
    [4102, 'real'],
  ] as const) {
    children.push(
      spawn('node', ['dist/main.js'], { cwd: API_DIR, env: apiEnv(port, limits), stdio: 'ignore' }),
    );
    await waitFor(`http://127.0.0.1:${port}/health`);
  }

  console.log(`3/5 Pregătire: ${OPERATORS} operatori și ${ALTCHAS} dovezi anti-spam…`);
  const { db, close } = createDb(ownerUrl, { max: 1 });
  const passwordHash = await hashPassword(PASSWORD);
  const emails: string[] = [];
  for (let i = 0; i < OPERATORS; i++) {
    const inst = i % 2 ? DEMO.south : DEMO.north;
    const email = `stres-op-${i}@${inst.slug}.example.test`;
    await db.insert(schema.users).values({
      institutionId: inst.institutionId,
      role: 'operator',
      name: `Operator Stres ${i}`,
      email,
      passwordHash,
    });
    emails.push(email);
  }
  await close();
  const sessions: string[] = [];
  for (const e of emails) sessions.push(await operatorSession('http://127.0.0.1:4101', e));
  const inst = await (await fetch('http://127.0.0.1:4101/public/institutions/demo-nord')).json();
  const data = {
    sessions,
    altchas: await altchas('http://127.0.0.1:4101', ALTCHAS),
    slug: 'demo-nord',
    categoryIds: (inst.categories as Array<{ id: string }>).map((c) => c.id),
  };
  const dataFile = join(tmpdir(), 'sesizo-stress-data.json');
  writeFileSync(dataFile, JSON.stringify(data));
  // O poză obișnuită de telefon (aprox. 1 MP), pentru o treime din sesizări.
  const photoFile = join(tmpdir(), 'sesizo-stress-photo.jpg');
  writeFileSync(
    photoFile,
    await sharp({
      create: { width: 1200, height: 900, channels: 3, background: { r: 110, g: 100, b: 90 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );

  console.log('4/5 Scenariile k6…');
  const k6 = spawnSync(
    K6,
    [
      'run',
      '--quiet',
      '--summary-export',
      fileURLToPath(new URL('summary.json', RESULTS)),
      '-e',
      `DATA=${dataFile}`,
      '-e',
      `PHOTO=${photoFile}`,
      '-e',
      'CAPACITY=http://127.0.0.1:4101',
      '-e',
      'DEFENSE=http://127.0.0.1:4102',
      fileURLToPath(new URL('scenarios.js', HERE)),
    ],
    { stdio: 'inherit' },
  );

  console.log('5/5 Verificarea datelor după stres…');
  const check = await integrity();
  writeFileSync(new URL('integrity.json', RESULTS), JSON.stringify(check, null, 2));
  console.table(check);
  const bad =
    check.duplicateCodes +
    check.duplicateRegistrations +
    check.reportsWithoutHistory +
    check.auditRowsOutsideChain +
    check.brokenChains;
  if (bad > 0 || k6.status !== 0) process.exitCode = 1;
  console.log(bad > 0 ? '✗ Probleme de integritate (vezi mai sus).' : '✓ Datele sunt întregi.');
} finally {
  stopAll();
}
