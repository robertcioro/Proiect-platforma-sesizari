import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  totpCode,
  URLS,
  saveRecoveryCodes,
} from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('administrare: cont nou prin invitație, categorie nouă, resetare 2FA, jurnal', async ({
  page,
  request,
  browser,
}) => {
  // Un admin nou, doar pentru acest test.
  const adminEmail = testEmail('admin');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin Test Setări',
      email: adminEmail,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, adminEmail);
  await page.getByRole('link', { name: 'Setări' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Setări');
  await expectAccessible(page);

  // 1. Cont nou pentru un executant, în echipa „Drumuri și trotuare”.
  const workerEmail = testEmail('executant-nou');
  await page.getByRole('button', { name: 'Adaugă utilizator' }).click();
  await page.getByLabel('Nume și prenume').fill('Vasile Ionescu');
  await page.getByLabel('Email de serviciu').fill(workerEmail);
  await page.getByLabel('Rol').selectOption({ label: 'Executant' });
  await page
    .getByLabel('Echipă (pentru executanți)')
    .selectOption({ label: 'Drumuri și trotuare' });
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Creează și trimite invitația' }).click();
  await expect(
    page.getByText('Contul a fost creat. Invitația a fost trimisă pe email.'),
  ).toBeVisible();
  const row = page.getByRole('row', { name: /Vasile Ionescu/ });
  await expect(row).toContainText('Invitație trimisă');
  await expect(row).toContainText('Drumuri și trotuare');

  // 2. Persoana își alege parola din linkul primit pe email (o parolă slabă e refuzată).
  const invite = await latestMail(request, workerEmail, 'Invitație');
  const link = invite.text.match(/(http:\/\/\S+\/invitatie\/[A-Za-z0-9_-]{43})/)![1]!;
  const worker = await (await browser.newContext()).newPage();
  await worker.goto(link);
  await expect(worker.getByRole('heading', { name: 'Alege-ți parola' })).toBeVisible();
  await expectAccessible(worker);
  await worker.getByLabel('Parola nouă').fill('password2026!');
  await worker.getByLabel('Repetă parola').fill('password2026!');
  await worker.getByRole('button', { name: 'Setează parola' }).click();
  await expect(worker.getByRole('alert').filter({ hasText: 'prea des folosită' })).toBeVisible();
  const strong = 'cal verde pe dealul de la Recaș';
  await worker.getByLabel('Parola nouă').fill(strong);
  await worker.getByLabel('Repetă parola').fill(strong);
  await worker.getByRole('button', { name: 'Setează parola' }).click();
  await expect(worker.getByRole('heading', { name: 'Parola a fost setată' })).toBeVisible();

  await worker.getByRole('link', { name: 'Mergi la autentificare' }).click();
  await worker.getByLabel('Email').fill(workerEmail);
  await worker.getByLabel('Parola').fill(strong);
  await worker.getByRole('button', { name: 'Continuă' }).click();
  const secret = (await worker.locator('.secret').textContent())!.trim();
  await worker.getByLabel(/Codul de 6 cifre/).fill(totpCode(secret));
  await worker.getByRole('button', { name: 'Confirmă' }).click();
  await saveRecoveryCodes(worker);
  await expect(worker.getByRole('heading', { level: 1 })).toHaveText('Lucrările mele');

  // 3. Adminul resetează 2FA (telefon pierdut): confirmare la al doilea click; persoana e scoasă din aplicație.
  await page.reload();
  const workerRow = page.getByRole('row', { name: /Vasile Ionescu/ });
  await expect(workerRow).toContainText('verificare în doi pași activă');
  await workerRow.getByRole('button', { name: 'Resetează 2FA' }).click();
  await workerRow.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(workerRow).toContainText('2FA a fost resetat');
  await worker.reload();
  await expect(worker).toHaveURL(`${URLS.staff}/login`);
  expect((await latestMail(request, workerEmail, 'resetată')).subject).toBe(
    'Autentificarea în doi pași a fost resetată',
  );

  // 4. Categorie nouă → apare imediat în formularul cetățeanului.
  await page.getByRole('link', { name: 'Categorii' }).click();
  await page.getByRole('button', { name: 'Adaugă categorie' }).click();
  await page.getByLabel('Nume (îl vede cetățeanul)').fill('Semafoare');
  await page.getByLabel('Exemple (ex. „Gropi, trotuare”)').fill('Semafoare defecte');
  await page.getByLabel('Termen de rezolvare (zile)').fill('2');
  await page.getByRole('button', { name: 'Adaugă', exact: true }).click();
  await expect(page.getByText('Semafoare defecte · 2 zile')).toBeVisible();
  await expectAccessible(page);
  const citizen = await (await browser.newContext()).newPage();
  await citizen.goto(`${URLS.public}/demo-nord/sesizare-noua`);
  await expect(citizen.getByText('Semafoare', { exact: true })).toBeVisible();

  // 5. Jurnalul de audit arată ce s-a întâmplat, cu filtre.
  await page.getByRole('link', { name: 'Jurnal de audit' }).click();
  await page.getByLabel('Acțiune').selectOption({ label: '2FA resetat' });
  await page.getByRole('button', { name: 'Aplică' }).click();
  await expect(page.getByRole('row', { name: /2FA resetat/ }).first()).toContainText(
    'Admin Test Setări',
  );
  await expectAccessible(page);

  // 6. Exportul pentru control: fișierul are antetul, verificarea și rândurile filtrate.
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descarcă pentru control (Excel/CSV)' }).click();
  const file = await downloading;
  expect(file.suggestedFilename()).toMatch(/^jurnal-audit_\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = (await file.createReadStream()).toArray();
  const text = Buffer.concat(await csv).toString('utf8');
  expect(text).toContain('"Jurnal de audit"');
  expect(text).toContain('"Verificarea jurnalului";"Intact');
  expect(text).toContain('"2FA resetat"');
  await expect(
    page.getByRole('status').filter({ hasText: 'Fișierul a fost descărcat' }),
  ).toBeVisible();
});
