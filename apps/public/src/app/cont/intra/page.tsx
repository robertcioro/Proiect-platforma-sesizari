import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCitizenMe } from '../../../lib/citizen.server';
import { EmailLinkForm, LoginForm } from '../AccountForms';
import { AccountShell, accountMetadata } from '../AccountShell';

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.login'))('title'));
}

export default async function LoginPage() {
  if (await getCitizenMe()) redirect('/cont');
  const t = await getTranslations('account.login');
  return (
    <AccountShell title={t('title')} intro={t('intro')}>
      <section className="ui-card stack">
        <LoginForm />
      </section>
      <section className="ui-card stack" aria-labelledby="fara-parola">
        <h2 id="fara-parola">{t('linkTitle')}</h2>
        <p className="muted">{t('linkText')}</p>
        <EmailLinkForm kind="login" />
      </section>
      <p>
        {t('noAccount')} <Link href="/cont/inregistrare">{t('register')}</Link>
      </p>
    </AccountShell>
  );
}
