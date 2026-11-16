import { expect, test } from '@playwright/test';
import { prepareService } from './appointments.fixtures';
import { expectAccessible, latestMail, testEmail, URLS } from './fixtures';

const linkIn = (text: string, kind: 'confirma' | 'renunta') =>
  text.match(new RegExp(`http\\S+/programari/anunta/${kind}/[A-Za-z0-9_-]+`))![0];

test('lista de așteptare: înscriere, confirmare din email, apoi renunțare', async ({
  page,
  request,
}) => {
  test.setTimeout(90_000);
  const service = await prepareService({ name: `Așteptare E2E ${Date.now()}` });
  const email = testEmail('asteptare');
  await page.goto(`${URLS.public}/demo-nord/programari`);
  const choose = page.getByRole('button', { name: `Alege: ${service}` });
  if (await choose.count()) await choose.click();
  await expect(page.getByRole('heading', { level: 3, name: service })).toBeVisible();

  await page.getByRole('button', { name: /Anunță-mă dacă se eliberează/ }).click();
  await expect(
    page.getByRole('heading', { name: 'Anunță-mă când se eliberează o oră' }),
  ).toBeFocused();
  await page.getByRole('button', { name: 'Anunță-mă', exact: true }).click();
  await expect(page.getByText('Adresa de email nu pare corectă.')).toBeVisible();
  await page.getByLabel('Adresa de email').fill(email);
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Anunță-mă', exact: true }).click();
  await expect(page.getByText(`Ți-am trimis un email la ${email}`)).toBeVisible();

  const mail = await latestMail(request, email, 'Confirmă: te anunțăm');
  await page.goto(linkIn(mail.text, 'confirma'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Confirmă înscrierea');
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gata, te anunțăm');
  await expect(page.getByText(`„${service}”`)).toBeVisible();
  // „Mergi la programări” deschide direct serviciul.
  await page.getByRole('link', { name: 'Mergi la programări' }).click();
  await expect(page.getByRole('heading', { level: 3, name: service })).toBeVisible();

  await page.goto(linkIn(mail.text, 'renunta'));
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Nu mai vrei să fii anunțat?');
  await page.getByRole('button', { name: 'Nu mai vreau' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gata, ți-am șters adresa');
  await expectAccessible(page);

  // Linkul de confirmare nu mai găsește nimic.
  await page.goto(linkIn(mail.text, 'confirma'));
  await page.getByRole('button', { name: 'Confirmă' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Linkul nu mai este valabil');
});
