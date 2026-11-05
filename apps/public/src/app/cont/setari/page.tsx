import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getCitizenMe } from '../../../lib/citizen.server';
import { AccountShell, accountMetadata } from '../AccountShell';
import { DeleteForm, NameForm, PasswordForm } from './SettingsForms';

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.settings'))('title'));
}

/** Setările contului: numele, parola, descărcarea datelor și ștergerea contului. */
export default async function AccountSettingsPage() {
  const me = await getCitizenMe();
  if (!me) redirect('/cont/intra');
  const t = await getTranslations('account.settings');
  return (
    <AccountShell title={t('title')} intro={me.email}>
      <p>
        <Link href="/cont">{t('back')}</Link>
      </p>
      <section className="ui-card stack" aria-labelledby="nume">
        <h2 id="nume">{t('nameTitle')}</h2>
        <NameForm name={me.name} />
      </section>
      <section className="ui-card stack" aria-labelledby="parola">
        <h2 id="parola">{t('passwordTitle')}</h2>
        <PasswordForm />
      </section>
      <section className="ui-card stack" aria-labelledby="date">
        <h2 id="date">{t('dataTitle')}</h2>
        <p className="muted">{t('dataText')}</p>
        {/* Descărcare directă (cookie-ul contului merge cu cererea). */}
        <a href="/api/citizen/export" download className="ui-button ui-button--secondary">
          {t('export')}
        </a>
      </section>
      <section className="ui-card stack" aria-labelledby="stergere">
        <h2 id="stergere">{t('deleteTitle')}</h2>
        <p className="muted">{t('deleteText')}</p>
        <DeleteForm />
      </section>
    </AccountShell>
  );
}
