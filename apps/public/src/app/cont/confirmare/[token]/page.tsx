import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TokenAction } from '../../AccountForms';
import { AccountShell, accountMetadata } from '../../AccountShell';

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.confirm'))('title'));
}

/** Linkul din emailul de confirmare: contul se activează la apăsarea butonului. */
export default async function ConfirmAccountPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) notFound();
  const t = await getTranslations('account.confirm');
  return (
    <AccountShell title={t('title')} intro={t('text')}>
      <TokenAction kind="confirm" token={token} />
    </AccountShell>
  );
}
