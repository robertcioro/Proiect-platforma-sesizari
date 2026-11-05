import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCitizenMe } from '../../../lib/citizen.server';
import { RegisterForm } from '../AccountForms';
import { AccountShell, accountMetadata } from '../AccountShell';

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.register'))('title'));
}

export default async function RegisterPage() {
  if (await getCitizenMe()) redirect('/cont');
  const t = await getTranslations('account.register');
  return (
    <AccountShell title={t('title')} intro={t('intro')}>
      <section className="ui-card stack">
        <RegisterForm />
      </section>
      <p>
        {t('haveAccount')} <Link href="/cont/intra">{t('login')}</Link>
      </p>
    </AccountShell>
  );
}
