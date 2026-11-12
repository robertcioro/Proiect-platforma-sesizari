import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import { apiReport, E2E_PASSWORD, expectAccessible, firstLogin, testEmail, URLS } from './fixtures';

const NORD = '00000000-0000-4000-8000-00000000a001';

test('date personale: setări (DPO, păstrare) vizibile public; cererea unui cetățean (ștergere)', async ({
  page,
  request,
}) => {
  const email = testEmail('admin-gdpr');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: NORD,
      role: 'admin',
      name: 'Admin GDPR',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  const citizen = testEmail('cetatean-gdpr');
  const report = await apiReport(
    request,
    'demo-nord',
    { description: 'Sunt Maria, de la nr. 9' },
    citizen,
  );

  await firstLogin(page, email);
  await page.goto(`${URLS.staff}/setari/date-personale`);
  await expect(page.getByRole('heading', { name: 'Protecția datelor' })).toBeVisible();
  await page.getByLabel('Responsabilul cu protecția datelor (DPO)').fill('Compartimentul juridic');
  await page
    .getByLabel('Emailul pentru cereri privind datele personale')
    .fill('dpo@demo-nord.example.test');
  await page
    .getByLabel('Cât păstrăm emailurile cetățenilor după închiderea sesizării')
    .selectOption({ label: '12 luni' });
  await page.getByRole('button', { name: 'Salvează' }).click();
  await expect(page.getByText('Am salvat.')).toBeVisible();
  await expectAccessible(page);

  // Pagina publică „Date personale” (din subsolul paginii primăriei).
  const portal = await page.context().newPage();
  await portal.goto(`${URLS.public}/demo-nord`);
  await portal.getByRole('link', { name: 'Date personale' }).click();
  await expect(portal.getByRole('heading', { level: 1 })).toHaveText('Date personale');
  await expect(portal.getByText(/la 12 luni după închiderea sesizării/)).toBeVisible();
  await expect(portal.getByRole('link', { name: 'dpo@demo-nord.example.test' })).toBeVisible();
  await expectAccessible(portal);

  // Cererea unui cetățean: găsim datele, apoi le ștergem.
  await page.getByLabel('Emailul cetățeanului').fill(citizen);
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page.getByText(/O sesizare trimisă/)).toBeVisible();
  await expect(page.getByText(report.code)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Descarcă datele (fișier)' }).click();
  const file = await download;
  const json = JSON.parse(
    Buffer.concat(await (await file.createReadStream()).toArray()).toString(),
  );
  expect(json.reports[0]).toMatchObject({
    code: report.code,
    description: 'Sunt Maria, de la nr. 9',
  });

  await page.getByRole('button', { name: 'Șterge datele personale' }).click();
  await page.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(
    page.getByText(
      'Gata. Date personale șterse pentru: o sesizare, nicio susținere, nicio programare, nicio poză.',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Caută' }).click();
  await expect(page.getByText('Nu avem date despre acest email.')).toBeVisible();

  // Setările înapoi la implicit (pentru celelalte teste).
  await request.fetch(`${URLS.staff}/api/admin/privacy`, {
    method: 'PUT',
    headers: {
      cookie: (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; '),
    },
    data: { dpoName: null, dpoEmail: null, retentionMonths: 24 },
  });
});
