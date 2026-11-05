import { getTranslations } from 'next-intl/server';
import { EmailLinkForm } from '../AccountForms';
import { AccountShell, accountMetadata } from '../AccountShell';

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.reset'))('title'));
}

export default async function ResetRequestPage() {
  const t = await getTranslations('account.reset');
  return (
    <AccountShell title={t('title')} intro={t('intro')}>
      <section className="ui-card stack">
        <EmailLinkForm kind="reset" />
      </section>
    </AccountShell>
  );
}
