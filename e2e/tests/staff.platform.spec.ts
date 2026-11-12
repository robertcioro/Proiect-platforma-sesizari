import { createDb, hashPassword, schema } from '@sesizo/db';
import { expect, test } from '@playwright/test';
import {
  E2E_PASSWORD,
  expectAccessible,
  firstLogin,
  latestMail,
  testEmail,
  URLS,
} from './fixtures';

// Instituția internă „Platformă” (aceeași valoare ca PLATFORM_INSTITUTION_ID din @sesizo/shared).
const PLATFORM_INSTITUTION_ID = '00000000-0000-4000-8000-000000000001';

test.beforeEach(async ({ page }) => {
  await page.route(/tile\.openstreetmap\.org/, (route) => route.abort());
});

test('proprietarul platformei: implementează o primărie nouă cu asistentul; nu intră în panoul primăriilor', async ({
  page,
  request,
}) => {
  const email = testEmail('proprietar');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name: 'Proprietar Platformă',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email, 'Platforma, pe scurt');
  await expect(page.getByRole('link', { name: 'Tablou de bord' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  // Paginile primăriilor nu sunt pentru el: ajunge înapoi la /platforma.
  for (const path of ['/', '/setari', '/rapoarte']) {
    await page.goto(`${URLS.staff}${path}`);
    await expect(page).toHaveURL(`${URLS.staff}/platforma`);
  }
  // Tabloul de bord: cifrele platformei, oamenii pe roluri, pulsul, scorul de sănătate.
  await expect(page.getByRole('heading', { name: 'Utilizatori înrolați' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pulsul platformei' })).toBeVisible();
  await expect(page.getByText('În timp real')).toBeVisible();
  await expect(page.getByRole('row', { name: /Primăria Demo Nord/ })).toBeVisible();
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/tablou-platforma.png', fullPage: true });

  // Modul prezentare: secțiuni care se schimbă (aici, cu „Următorul”).
  await page.getByRole('link', { name: 'Mod prezentare' }).click();
  await expect(page.getByRole('heading', { name: 'Sesizările pe platformă' })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Următorul' }).click();
  await expect(page.getByRole('heading', { name: 'Oamenii din platformă' })).toBeVisible();

  // Sănătatea tehnică: emailuri, erori, lucrări automate, stocare, copia de siguranță.
  await page.getByRole('link', { name: 'Sistem' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sănătatea tehnică');
  await expect(page.getByText('Nu e configurată încă')).toBeVisible();
  await expectAccessible(page);

  await page.getByRole('link', { name: 'Clienți', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Clienți');
  await expect(page.getByRole('row', { name: /Primăria Demo Nord/ })).toBeVisible();
  await expectAccessible(page);

  // „Adaugă un client”: asistentul, pas cu pas; clientul rămâne ascuns până la lansare.
  const tag = Math.random().toString(36).slice(2, 6);
  const name = `Primăria Comunei Șoimuș ${tag}`;
  const slug = `primaria-comunei-soimus-${tag}`;
  await page.getByRole('link', { name: /Adaugă un client/ }).click();
  await page.getByLabel('Numele organizației').fill(name);
  await expect(page.getByLabel('Adresa paginii')).toHaveValue(slug);
  await page.getByRole('button', { name: 'Creează și continuă' }).click();
  await expect(page.getByText('Mută harta pe localitate.')).toBeVisible();
  const map = page.getByRole('region', { name: /Hartă pentru alegerea centrului/ });
  await map.focus();
  await page.keyboard.press('ArrowUp');
  // Harta s-a mutat (după scurta animație): mesajul dispare.
  await expect(page.getByText('Mută harta pe localitate.')).toBeHidden();
  await page.getByRole('button', { name: 'Creează și continuă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Implementare: ${name}`);
  await expect(page.getByRole('heading', { level: 2, name: 'Tipul și structura' })).toBeVisible();

  // Încă nepublicată.
  const portal = await page.context().newPage();
  await portal.goto(`${URLS.public}/${slug}`);
  await expect(portal.getByRole('heading', { level: 1 })).not.toContainText(name);

  // 2. Tipul: comună (categorii și departamente propuse); 3–5: valorile propuse.
  await page.getByRole('button', { name: /Comună/ }).click();
  await expect(
    page.getByRole('textbox', { name: 'Departamentul care o primește' }).first(),
  ).toHaveValue('Compartimentul Tehnic');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Salvează și continuă' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Funcțiile' })).toBeVisible();
  // Programările sunt oprite implicit; le pornim pentru acest client.
  const appointments = page.getByRole('checkbox', { name: /^Programări/ });
  await expect(appointments).not.toBeChecked();
  await appointments.check();
  await page.getByRole('button', { name: 'Salvează și continuă' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Registrul' })).toBeVisible();
  await page.getByRole('button', { name: 'Salvează și continuă' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Date personale' })).toBeVisible();
  await page.getByRole('button', { name: 'Salvează și continuă' }).click();

  // 6. Echipa: primul administrator (invitația pleacă la lansare).
  await expect(page.getByRole('heading', { level: 2, name: 'Echipa' })).toBeVisible();
  const adminEmail = testEmail('primul-admin');
  await page.getByLabel('Nume și prenume').fill('Maria Primul Admin');
  await page.getByLabel('Email', { exact: true }).fill(adminEmail);
  await page.getByRole('button', { name: 'Adaugă', exact: true }).click();
  await expect(page.getByRole('cell', { name: adminEmail })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Continuă', exact: true }).click();

  // 7. Verificare și lansare.
  await expect(
    page.getByRole('heading', { level: 2, name: 'Verificare și lansare' }),
  ).toBeVisible();
  await expect(page.getByText(/Programări pornite: după lansare, adminul primăriei/)).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Lansează clientul' }).click();
  await expect(page.getByText('Clientul a fost lansat.')).toBeVisible();
  const row = page.getByRole('row', { name: new RegExp(name) });
  await expect(row).toBeVisible();
  await page.screenshot({ path: 'test-results/platforma.png', fullPage: true });

  const invite = await latestMail(request, adminEmail, 'Invitație');
  expect(invite.text).toContain(`${URLS.staff}/invitatie/`);

  // Portalul cetățenilor are acum pagina noii primării, cu categoriile comunei.
  await portal.goto(`${URLS.public}/${slug}`);
  await expect(portal.getByRole('heading', { level: 1 })).toContainText(name);
  await expect(portal.getByText('Salubritate')).toBeVisible();

  // Încă un admin, din rândul instituției.
  await row.getByRole('button', { name: `Invită un admin pentru ${name}` }).click();
  const second = testEmail('al-doilea-admin');
  await row.getByLabel('Nume și prenume').fill('Ion Al Doilea');
  await row.getByLabel('Email de serviciu').fill(second);
  await row.getByRole('button', { name: 'Trimite invitația' }).click();
  await expect(row.getByText('Invitație trimisă.')).toBeVisible();
  await latestMail(request, second, 'Invitație');

  // Suspendare: portalul nu mai are pagina; reactivare: revine.
  await row.getByRole('button', { name: 'Suspendă' }).click();
  await row.getByRole('button', { name: /Sigur\?/ }).click();
  await expect(row).toContainText('suspendată din');
  await expectAccessible(page);
  await portal.reload();
  await expect(portal.getByRole('heading', { level: 1 })).not.toContainText(name);
  await row.getByRole('button', { name: `Reactivează ${name}` }).click();
  await expect(row).not.toContainText('suspendată din');
  await portal.reload();
  await expect(portal.getByRole('heading', { level: 1 })).toContainText(name);
});

test('modul suport: intră cu motiv în panoul unei primării, vizibil în jurnalul ei, apoi iese', async ({
  page,
}) => {
  const email = testEmail('proprietar-suport');
  const db = createDb(process.env.TEST_DATABASE_URL_OWNER!, { max: 1 });
  try {
    await db.db.insert(schema.users).values({
      institutionId: PLATFORM_INSTITUTION_ID,
      role: 'super_admin',
      name: 'Proprietar Suport',
      email,
      passwordHash: await hashPassword(E2E_PASSWORD),
    });
  } finally {
    await db.close();
  }
  await firstLogin(page, email, 'Platforma, pe scurt');

  // Căutarea rapidă (Ctrl+K): instituția, apoi „Intră ca suport” deschide direct formularul.
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Căutare rapidă' });
  await expect(palette).toBeVisible();
  await palette.getByLabel('Caută un client, o persoană sau un număr de sesizare').fill('Demo Sud');
  await expect(palette.getByRole('heading', { name: 'Clienți' })).toBeVisible();
  await expectAccessible(page);
  await palette.getByRole('link', { name: 'Intră ca suport' }).first().click();
  const row = page.getByRole('row', { name: /Primăria Demo Sud/ });
  await expect(row.getByLabel('Motivul intrării')).toBeVisible();
  await row.getByRole('button', { name: 'Intră ca administrator' }).click();
  await expect(row.getByText('Scrie motivul (cel puțin 10 caractere).')).toBeVisible();
  await row.getByLabel('Motivul intrării').fill('Test automat: verific configurarea categoriilor.');
  await expectAccessible(page);
  await row.getByRole('button', { name: 'Intră ca administrator' }).click();

  // Panoul primăriei, ca administrator, cu banda „Mod suport” pe fiecare pagină.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sesizări');
  const banner = page.getByRole('region', { name: 'Mod suport' });
  await expect(banner).toContainText('Primăria Demo Sud');
  await expect(banner).toContainText('verific configurarea categoriilor');
  await expectAccessible(page);
  await page.screenshot({ path: 'test-results/mod-suport.png' });

  await page.getByRole('link', { name: 'Setări' }).click();
  await expect(page.getByRole('row', { name: /Suport platformă/ })).toContainText('Cont de suport');
  await page.getByRole('link', { name: 'Jurnal de audit' }).click();
  await expect(page.getByRole('row', { name: /Intrare în modul suport/ }).first()).toContainText(
    'verific configurarea categoriilor',
  );
  await expect(banner).toBeVisible();

  await banner.getByRole('button', { name: 'Ieși din modul suport' }).click();
  await expect(page).toHaveURL(`${URLS.staff}/platforma`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Platforma, pe scurt');
  await expect(page.getByRole('region', { name: 'Mod suport' })).toHaveCount(0);
});
