import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { NewPasswordForm } from '../../AccountForms';
import { AccountShell, accountMetadata } from '../../AccountShell';

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.reset'))('newTitle'));
}

export default async function NewPasswordPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) notFound();
  const t = await getTranslations('account.reset');
  return (
    <AccountShell title={t('newTitle')}>
      <section className="ui-card stack">
        <NewPasswordForm token={token} />
      </section>
    </AccountShell>
  );
}
