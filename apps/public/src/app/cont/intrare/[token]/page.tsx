import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { TokenAction } from '../../AccountForms';
import { AccountShell, accountMetadata } from '../../AccountShell';

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata() {
  return accountMetadata((await getTranslations('account.linkLogin'))('title'));
}

/** Linkul de intrare fără parolă: intră la apăsarea butonului. */
export default async function LinkLoginPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) notFound();
  const t = await getTranslations('account.linkLogin');
  return (
    <AccountShell title={t('title')} intro={t('text')}>
      <TokenAction kind="linkLogin" token={token} />
    </AccountShell>
  );
}
